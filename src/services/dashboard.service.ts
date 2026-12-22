import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { database, type Transaction } from "@/db";
import { assignments, leads, notificationJobs, payments, providers, services, webhookEvents } from "@/db/schema";

async function providerOverview(tx: Transaction) {
  const result = await tx.execute<{
    id: number; name: string; active: boolean; monthlyQuota: number; used: number; remaining: number;
    historical: number; services: string[]; subscription: "ACTIVE" | "EXPIRED" | "NONE";
    periodEnd: string | null;
  }>(sql`
    SELECT p.id, p.name, p.is_active AS active, p.monthly_quota AS "monthlyQuota",
      coalesce(q.used_quota, 0) AS used, coalesce(q.quota_limit - q.used_quota, 0) AS remaining,
      (SELECT count(*)::int FROM lead_assignments a WHERE a.provider_id = p.id) AS historical,
      ARRAY(SELECT s.name FROM provider_services ps JOIN services s ON s.id = ps.service_id
        WHERE ps.provider_id = p.id ORDER BY s.id) AS services,
      CASE WHEN sub.period_end > statement_timestamp() THEN 'ACTIVE' WHEN sub.id IS NOT NULL THEN 'EXPIRED' ELSE 'NONE' END AS subscription,
      q.period_end::text AS "periodEnd"
    FROM providers p
    LEFT JOIN provider_quota_periods q ON q.provider_id = p.id
      AND q.period_start <= statement_timestamp() AND q.period_end > statement_timestamp()
    LEFT JOIN subscriptions sub ON sub.provider_id = p.id AND sub.status = 'ACTIVE'
    ORDER BY p.id
  `);
  return result.rows;
}

export async function getDashboard(filters: { providerId: number; serviceId?: number; search: string; page: number; pageSize: number }) {
  const pattern = "%" + filters.search.replace(/[\\%_]/g, "\\$&") + "%";
  const criteria = and(
    eq(assignments.providerId, filters.providerId),
    filters.serviceId ? eq(leads.serviceId, filters.serviceId) : undefined,
    filters.search ? or(ilike(leads.customerName, pattern), ilike(leads.mobileNumber, pattern), ilike(leads.city, pattern)) : undefined,
  );
  return database().orm.transaction(async (tx) => {
    const [counts] = await tx.select({
      total: sql<number>`count(*)::int`,
      allocated: sql<number>`(count(*) FILTER (WHERE ${leads.status} = 'ALLOCATED'))::int`,
      pending: sql<number>`(count(*) FILTER (WHERE ${leads.status} = 'PENDING'))::int`,
    }).from(leads);
    const providers = await providerOverview(tx);
    const [filtered] = await tx.select({ total: sql<number>`count(*)::int` }).from(assignments)
      .innerJoin(leads, eq(assignments.leadId, leads.id)).where(criteria);
    const received = await tx.select({
      id: leads.id, customerName: leads.customerName, mobileNumber: leads.mobileNumber, city: leads.city,
      service: services.name, description: leads.description, assignedAt: assignments.assignedAt,
    }).from(assignments).innerJoin(leads, eq(assignments.leadId, leads.id))
      .innerJoin(services, eq(services.id, leads.serviceId)).where(criteria)
      .orderBy(desc(assignments.assignedAt), desc(assignments.id)).limit(filters.pageSize).offset((filters.page - 1) * filters.pageSize);
    return { counts, providers, received, filteredTotal: filtered.total, page: filters.page, pageSize: filters.pageSize };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function getTestState() {
  return database().orm.transaction(async (tx) => ({
    providers: await providerOverview(tx),
    pending: await tx.select({
      id: leads.id, serviceId: leads.serviceId, pendingReason: leads.pendingReason, createdAt: leads.createdAt,
    }).from(leads).where(eq(leads.status, "PENDING")).orderBy(desc(leads.createdAt), desc(leads.id)).limit(20),
    jobs: await tx.select().from(notificationJobs).where(inArray(notificationJobs.status, ["FAILED", "PENDING"]))
      .orderBy(desc(notificationJobs.createdAt), desc(notificationJobs.id)).limit(20),
    payments: await tx.select({ payment: payments, providerName: providers.name }).from(payments)
      .innerJoin(providers, eq(providers.id, payments.providerId))
      .where(or(eq(payments.status, "PENDING"), inArray(payments.id, tx.select({ id: payments.id }).from(payments)
        .orderBy(desc(payments.createdAt), desc(payments.id)).limit(20))))
      .orderBy(desc(payments.createdAt), desc(payments.id)),
    events: await tx.select({
      id: webhookEvents.externalEventId, paymentId: webhookEvents.paymentId, type: webhookEvents.eventType,
      status: webhookEvents.processingStatus, receivedAt: webhookEvents.receivedAt,
    }).from(webhookEvents).orderBy(desc(webhookEvents.receivedAt), desc(webhookEvents.id)).limit(20),
  }), { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function listServices() {
  return database().orm.select({ id: services.id, name: services.name }).from(services).orderBy(asc(services.id));
}
