import { and, eq, sql } from "drizzle-orm";
import { payments, providers, quotaPeriods, subscriptions, webhookEvents } from "@/db/schema";
import { coordinated } from "@/db/transactions";
import { ApiError } from "@/lib/errors";
import type { PaymentEvent } from "@/lib/validation";

export async function createPayment(providerId: number) {
  return coordinated(async (tx) => {
    const [provider] = await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, providerId));
    if (!provider) throw new ApiError(404, "PROVIDER_NOT_FOUND", "Provider was not found.");
    const [pending] = await tx.select().from(payments)
      .where(and(eq(payments.providerId, providerId), eq(payments.status, "PENDING"))).limit(1);
    if (pending) return { paymentId: pending.id, status: pending.status, reused: true };
    const [payment] = await tx.insert(payments).values({ providerId }).returning();
    return { paymentId: payment.id, status: payment.status, reused: false };
  });
}

export async function processPayment(event: PaymentEvent) {
  return coordinated(async (tx) => {
    const [recorded] = await tx.select().from(webhookEvents).where(eq(webhookEvents.externalEventId, event.eventId));
    if (recorded) {
      const payload = recorded.payload as PaymentEvent;
      if (recorded.paymentId !== event.paymentId || payload.status !== event.status) {
        throw new ApiError(409, "EVENT_ID_CONFLICT", "This event ID already belongs to a different payment event.");
      }
      const [current] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.id, event.paymentId));
      return { outcome: "DUPLICATE_EVENT" as const, paymentId: event.paymentId, status: current.status };
    }

    const [payment] = await tx.select().from(payments).where(eq(payments.id, event.paymentId)).for("update");
    if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "Payment was not found.");
    await tx.insert(webhookEvents).values({
      externalEventId: event.eventId, paymentId: payment.id,
      eventType: event.status === "SUCCESS" ? "payment.success" : "payment.failed",
      processingStatus: payment.status === "PENDING" ? "PROCESSED" : "IGNORED",
      payload: event,
    });
    if (payment.status !== "PENDING") {
      return { outcome: "PAYMENT_FINALIZED" as const, paymentId: payment.id, status: payment.status };
    }

    let subscriptionId: string | undefined;
    if (event.status === "SUCCESS") {
      const { rows: [period] } = await tx.execute<{ period_start: string; period_end: string }>(sql`
        WITH boundary AS (
          SELECT greatest(clock_timestamp(), max(period_start) + interval '1 microsecond') AS start_at
          FROM provider_quota_periods WHERE provider_id = ${payment.providerId}
        )
        SELECT start_at::text AS period_start,
          (((start_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC')::text AS period_end
        FROM boundary
      `);
      const { period_start: periodStart, period_end: periodEnd } = period;
      await tx.update(quotaPeriods).set({ periodEnd: periodStart }).where(and(
        eq(quotaPeriods.providerId, payment.providerId), sql`${quotaPeriods.periodEnd} > ${periodStart}::timestamptz`,
      ));
      await tx.update(subscriptions).set({
        status: "ENDED", updatedAt: sql`clock_timestamp()`,
        periodEnd: sql`least(${subscriptions.periodEnd}, ${periodStart}::timestamptz)`,
      }).where(and(eq(subscriptions.providerId, payment.providerId), eq(subscriptions.status, "ACTIVE")));
      const [subscription] = await tx.insert(subscriptions).values({
        providerId: payment.providerId, status: "ACTIVE", periodStart, periodEnd,
      }).returning({ id: subscriptions.id });
      subscriptionId = subscription.id;
      await tx.insert(quotaPeriods).values({ providerId: payment.providerId, periodStart, periodEnd });
    }
    await tx.update(payments).set({ status: event.status, processedAt: sql`clock_timestamp()`, subscriptionId })
      .where(eq(payments.id, payment.id));
    return { outcome: "PROCESSED" as const, paymentId: payment.id, status: event.status };
  });
}
