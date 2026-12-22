import { and, eq, sql } from "drizzle-orm";
import { database, type Transaction } from "@/db";
import { allocationState, assignments, leads, notificationJobs, providers, quotaPeriods } from "@/db/schema";
import { coordinated } from "@/db/transactions";
import { ApiError } from "@/lib/errors";
import { deliverJobs } from "./notification.service";

export const policies: Record<number, { mandatory: number[]; optional: number[] }> = {
  1: { mandatory: [1], optional: [2, 3, 4] },
  2: { mandatory: [5], optional: [6, 7, 8] },
  3: { mandatory: [1, 4], optional: [2, 3, 5, 6, 7, 8] },
};
export function rotate(optional: number[], cursor: number, count: number, eligible: ReadonlySet<number>) {
  const chosen: number[] = [];
  for (let scanned = 0; scanned < optional.length && chosen.length < count; scanned++) {
    const providerId = optional[cursor % optional.length];
    cursor = (cursor + 1) % optional.length;
    if (eligible.has(providerId)) chosen.push(providerId);
  }
  return { chosen, cursor };
}

type Lead = typeof leads.$inferSelect;
export type AllocationResult = {
  leadId: string; status: Lead["status"]; pendingReason: string | null; providerIds: number[];
};
export type AllocationWork = { result: AllocationResult; jobs: string[] };

export async function allocate(tx: Transaction, lead: Lead): Promise<AllocationWork> {
  async function pending(reason: string): Promise<AllocationWork> {
    await tx.update(leads).set({ pendingReason: reason, updatedAt: sql`clock_timestamp()` }).where(eq(leads.id, lead.id));
    return { result: { leadId: lead.id, status: "PENDING", pendingReason: reason, providerIds: [] }, jobs: [] };
  }
  if (lead.status === "ALLOCATED") {
    const rows = await tx.select({ id: assignments.providerId }).from(assignments).where(eq(assignments.leadId, lead.id));
    return { result: { leadId: lead.id, status: lead.status, pendingReason: null, providerIds: rows.map(({ id }) => id) }, jobs: [] };
  }
  if (lead.serviceId === null) return pending("SERVICE_REQUIRED");

  const policy = policies[lead.serviceId];
  if (!policy) throw new Error("Missing service allocation policy");
  const candidates = await tx.execute<{ provider_id: number; is_active: boolean; quota_id: string | null; has_capacity: boolean | null; allocated_at: string }>(sql`
    SELECT p.id AS provider_id, p.is_active, q.id AS quota_id, q.used_quota < q.quota_limit AS has_capacity,
      statement_timestamp()::text AS allocated_at
    FROM provider_services ps JOIN providers p ON p.id = ps.provider_id
    LEFT JOIN provider_quota_periods q ON q.provider_id = p.id
      AND q.period_start <= statement_timestamp() AND q.period_end > statement_timestamp()
    WHERE ps.service_id = ${lead.serviceId}
  `);
  const byId = new Map(candidates.rows.map((row) => [row.provider_id, row]));
  const eligible = new Set(candidates.rows.filter((row) => row.is_active && row.has_capacity).map((row) => row.provider_id));
  for (const id of policy.mandatory) {
    const provider = byId.get(id);
    if (!provider?.is_active) return pending("MANDATORY_PROVIDER_INACTIVE:" + id);
    if (!provider.quota_id) return pending("MANDATORY_PROVIDER_PERIOD_REQUIRED:" + id);
    if (!provider.has_capacity) return pending("MANDATORY_PROVIDER_QUOTA_EXHAUSTED:" + id);
  }

  const [state] = await tx.select().from(allocationState).where(eq(allocationState.serviceId, lead.serviceId));
  if (!state) throw new Error("Missing rotation state");
  const count = 3 - policy.mandatory.length;
  const { chosen, cursor } = rotate(policy.optional, state.rotationCursor, count, eligible);
  if (chosen.length !== count) return pending("INSUFFICIENT_OPTIONAL_PROVIDERS");

  const providerIds = [...policy.mandatory, ...chosen];
  const jobs: string[] = [];
  for (const providerId of providerIds) {
    const candidate = byId.get(providerId);
    const periodId = candidate?.quota_id;
    if (!periodId) throw new Error("Selected provider has no quota period");
    const [assignment] = await tx.insert(assignments).values({ leadId: lead.id, providerId, quotaPeriodId: periodId, assignedAt: candidate.allocated_at })
      .returning({ id: assignments.id });
    const quota = await tx.update(quotaPeriods).set({ usedQuota: sql`${quotaPeriods.usedQuota} + 1` })
      .where(and(eq(quotaPeriods.id, periodId), sql`${quotaPeriods.usedQuota} < ${quotaPeriods.quotaLimit}`))
      .returning({ id: quotaPeriods.id });
    if (quota.length !== 1) throw new Error("Guarded quota update failed");
    const [job] = await tx.insert(notificationJobs).values({ assignmentId: assignment.id }).returning({ id: notificationJobs.id });
    jobs.push(job.id);
  }
  await tx.update(allocationState).set({ rotationCursor: cursor, updatedAt: sql`clock_timestamp()` })
    .where(eq(allocationState.serviceId, lead.serviceId));
  await tx.update(leads).set({ status: "ALLOCATED", pendingReason: null, updatedAt: sql`clock_timestamp()` }).where(eq(leads.id, lead.id));
  return { result: { leadId: lead.id, status: "ALLOCATED", pendingReason: null, providerIds }, jobs };
}

export async function finishAllocation(work: AllocationWork, simulateFailure = false) {
  await deliverJobs(work.jobs, simulateFailure);
  return work.result;
}

export async function retryAllocations(id?: string, selectedServiceId?: number) {
  const rows = id ? [{ id }] : await database().orm.select({ id: leads.id }).from(leads)
    .where(and(eq(leads.status, "PENDING"), sql`${leads.serviceId} IS NOT NULL`))
    .orderBy(leads.createdAt, leads.id).limit(20);
  const results = [];
  for (const row of rows) {
    const work = await coordinated(async (tx) => {
      const [lead] = await tx.select().from(leads).where(eq(leads.id, row.id)).for("update");
      if (!lead) throw new ApiError(404, "LEAD_NOT_FOUND", "Enquiry was not found.");
      if (selectedServiceId && lead.status === "PENDING" && lead.serviceId === null) {
        const [updated] = await tx.update(leads).set({ serviceId: selectedServiceId }).where(eq(leads.id, lead.id)).returning();
        return allocate(tx, updated);
      }
      return allocate(tx, lead);
    });
    results.push(await finishAllocation(work));
  }
  return results;
}

export async function setProviderActive(id: number, active: boolean) {
  return coordinated(async (tx) => {
    const [row] = await tx.update(providers).set({ isActive: active, updatedAt: sql`clock_timestamp()` })
      .where(eq(providers.id, id)).returning();
    if (!row) throw new ApiError(404, "PROVIDER_NOT_FOUND", "Provider was not found.");
    return row;
  });
}
