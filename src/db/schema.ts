import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const created = () => time("created_at").notNull().defaultNow();
const updated = () => time("updated_at").notNull().defaultNow();
export const leadStatus = pgEnum("lead_status", ["PENDING", "ALLOCATED"]);
export const paymentStatus = pgEnum("payment_status", ["PENDING", "SUCCESS", "FAILED"]);
export const eventStatus = pgEnum("event_status", ["PROCESSED", "IGNORED"]);
export const jobStatus = pgEnum("job_status", ["PENDING", "FAILED", "SENT"]);
export const subscriptionStatus = pgEnum("subscription_status", ["ACTIVE", "ENDED"]);

export const services = pgTable("services", {
  id: integer().primaryKey(), name: text().notNull().unique(), createdAt: created(),
});
export const providers = pgTable("providers", {
  id: integer().primaryKey(), name: text().notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  monthlyQuota: integer("monthly_quota").notNull().default(10), createdAt: created(), updatedAt: updated(),
}, (t) => [check("providers_monthly_limit", sql`${t.monthlyQuota} = 10`)]);
export const providerServices = pgTable("provider_services", {
  providerId: integer("provider_id").notNull().references(() => providers.id),
  serviceId: integer("service_id").notNull().references(() => services.id),
}, (t) => [primaryKey({ columns: [t.providerId, t.serviceId] }), index("provider_services_service_idx").on(t.serviceId)]);
export const leads = pgTable("leads", {
  id: uuid().primaryKey().defaultRandom(), customerName: text("customer_name").notNull(),
  mobileNumber: text("mobile_number").notNull(), city: text().notNull(),
  serviceId: integer("service_id").references(() => services.id), description: text().notNull(),
  status: leadStatus().notNull().default("PENDING"), pendingReason: text("pending_reason"),
  createdAt: created(), updatedAt: updated(),
}, (t) => [
  unique("leads_mobile_service_key").on(t.mobileNumber, t.serviceId),
  uniqueIndex("leads_mobile_without_service_key").on(t.mobileNumber).where(sql`${t.serviceId} IS NULL`),
  check("leads_normalized_mobile", sql`${t.mobileNumber} ~ '^[6-9][0-9]{9}$'`),
  check("leads_status_consistency", sql`(${t.status} = 'ALLOCATED' AND ${t.serviceId} IS NOT NULL AND ${t.pendingReason} IS NULL) OR (${t.status} = 'PENDING' AND ${t.pendingReason} IS NOT NULL)`),
  index("leads_pending_created_idx").on(t.createdAt, t.id).where(sql`${t.status} = 'PENDING'`),
]);
export const quotaPeriods = pgTable("provider_quota_periods", {
  id: uuid().primaryKey().defaultRandom(), providerId: integer("provider_id").notNull().references(() => providers.id),
  periodStart: time("period_start").notNull(), periodEnd: time("period_end").notNull(),
  quotaLimit: integer("quota_limit").notNull().default(10), usedQuota: integer("used_quota").notNull().default(0),
  createdAt: created(),
}, (t) => [
  unique("quota_period_provider_key").on(t.id, t.providerId),
  index("quota_provider_dates_idx").on(t.providerId, t.periodStart, t.periodEnd),
  check("quota_limits", sql`${t.quotaLimit} = 10 AND ${t.usedQuota} BETWEEN 0 AND ${t.quotaLimit}`),
  check("quota_period_dates", sql`${t.periodStart} < ${t.periodEnd}`),
]);
export const assignments = pgTable("lead_assignments", {
  id: uuid().primaryKey().defaultRandom(), leadId: uuid("lead_id").notNull().references(() => leads.id),
  providerId: integer("provider_id").notNull().references(() => providers.id),
  quotaPeriodId: uuid("quota_period_id").notNull(), assignedAt: time("assigned_at").notNull().defaultNow(),
}, (t) => [
  unique("assignments_lead_provider_key").on(t.leadId, t.providerId),
  foreignKey({ columns: [t.quotaPeriodId, t.providerId], foreignColumns: [quotaPeriods.id, quotaPeriods.providerId] }),
  index("assignments_provider_received_idx").on(t.providerId, t.assignedAt, t.id),
  index("assignments_quota_idx").on(t.quotaPeriodId),
]);
export const allocationState = pgTable("allocation_state", {
  serviceId: integer("service_id").primaryKey().references(() => services.id),
  rotationCursor: integer("rotation_cursor").notNull().default(0), updatedAt: updated(),
}, (t) => [check("allocation_cursor_nonnegative", sql`${t.rotationCursor} >= 0`)]);
export const subscriptions = pgTable("subscriptions", {
  id: uuid().primaryKey().defaultRandom(), providerId: integer("provider_id").notNull().references(() => providers.id),
  status: subscriptionStatus().notNull(),
  periodStart: time("period_start").notNull(), periodEnd: time("period_end").notNull(), createdAt: created(), updatedAt: updated(),
}, (t) => [
  uniqueIndex("subscriptions_one_active_idx").on(t.providerId).where(sql`${t.status} = 'ACTIVE'`),
  check("subscription_period_dates", sql`${t.periodStart} < ${t.periodEnd}`),
]);
export const payments = pgTable("payments", {
  id: uuid().primaryKey().defaultRandom(), providerId: integer("provider_id").notNull().references(() => providers.id),
  subscriptionId: uuid("subscription_id").references(() => subscriptions.id),
  status: paymentStatus().notNull().default("PENDING"), createdAt: created(), processedAt: time("processed_at"),
}, (t) => [index("payments_provider_created_idx").on(t.providerId, t.createdAt)]);
export const webhookEvents = pgTable("webhook_events", {
  id: uuid().primaryKey().defaultRandom(), externalEventId: text("external_event_id").notNull().unique(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id), eventType: text("event_type").notNull(),
  processingStatus: eventStatus("processing_status").notNull(), payload: jsonb().notNull(),
  receivedAt: time("received_at").notNull().defaultNow(),
}, (t) => [index("webhook_payment_idx").on(t.paymentId)]);
export const notificationJobs = pgTable("notification_jobs", {
  id: uuid().primaryKey().defaultRandom(), assignmentId: uuid("assignment_id").notNull().unique().references(() => assignments.id),
  status: jobStatus().notNull().default("PENDING"), retryCount: integer("retry_count").notNull().default(0),
  lastError: text("last_error"), createdAt: created(), updatedAt: updated(),
}, (t) => [index("notification_jobs_status_created_idx").on(t.status, t.createdAt, t.id)]);
export const systemLocks = pgTable("system_locks", { name: text().primaryKey() });
export const requestWindows = pgTable("request_windows", {
  key: text().primaryKey(), hits: integer().notNull(), expiresAt: time("expires_at").notNull(),
}, (t) => [index("request_windows_expiry_idx").on(t.expiresAt)]);
