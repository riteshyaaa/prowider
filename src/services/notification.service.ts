import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { database } from "@/db";
import { notificationJobs } from "@/db/schema";

// The adapter is synchronous and performs no network I/O.
function simulateDelivery(simulateFailure: boolean) {
  if (simulateFailure) throw new Error("Simulated email delivery failure");
}

async function deliverJob(id: string, simulateFailure = false, retry = false) {
  return database().orm.transaction(async (tx) => {
    const [job] = await tx.select().from(notificationJobs)
      .where(and(eq(notificationJobs.id, id), ne(notificationJobs.status, "SENT")))
      .for("update", { skipLocked: true });
    if (!job || (!retry && job.status !== "PENDING")) return { id, status: "SKIPPED" as const };
    let status: "SENT" | "FAILED" = "SENT";
    let lastError: string | null = null;
    try { simulateDelivery(simulateFailure); }
    catch (error) {
      status = "FAILED";
      lastError = error instanceof Error ? error.message : "Delivery failed";
    }
    await tx.update(notificationJobs).set({
      status, lastError, retryCount: job.retryCount + 1, updatedAt: sql`clock_timestamp()`,
    }).where(eq(notificationJobs.id, id));
    return { id, status, lastError, attempts: job.retryCount + 1 };
  });
}

export async function deliverJobs(ids: string[], simulateFailure: boolean) {
  const results = await Promise.allSettled(ids.map((id) => deliverJob(id, simulateFailure)));
  for (const result of results) if (result.status === "rejected") console.error("Outbox job remains available for retry");
}

export async function retryNotifications(id?: string) {
  const rows = id ? [{ id }] : await database().orm.select({ id: notificationJobs.id }).from(notificationJobs)
    .where(inArray(notificationJobs.status, ["FAILED", "PENDING"])).orderBy(notificationJobs.createdAt, notificationJobs.id).limit(20);
  return Promise.all(rows.map((row) => deliverJob(row.id, false, true)));
}
