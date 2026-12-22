import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { database } from "@/db";
import { seed } from "@/db/seed";
import { POST as lead } from "@/app/api/leads/route";
import { POST as webhook } from "@/app/api/webhook/payment-success/route";
import { POST as subscribe } from "@/app/api/subscribe/route";
import { POST as generate } from "@/app/api/test-tools/generate/route";
import { GET as dashboard } from "@/app/api/dashboard/route";
import { GET as state } from "@/app/api/test-tools/state/route";
import { POST as login } from "@/app/api/auth/login/route";
import { retryAllocations, setProviderActive } from "@/services/allocation.service";
import { retryNotifications } from "@/services/notification.service";
import { newSession, sessionCookie } from "@/lib/auth";
import { signWebhook } from "@/lib/webhook";
import type { PaymentEvent } from "@/lib/validation";
import type { AllocationResult } from "@/services/allocation.service";

const origin = "http://localhost:3000";
const testPassword = "integration-password";
const invariants = readFileSync("tests/invariants.sql", "utf8");
let testUrl: string;
let sequence = 0;
let ready = false;

function example(serviceId: number | null = 1) {
  return {
    customerName: "Synthetic Customer", mobileNumber: "98" + String(++sequence).padStart(8, "0"),
    city: "Pune", serviceId, description: "Synthetic assessment enquiry.",
  };
}
function post(path: string, body: unknown, options: { admin?: boolean; headers?: Record<string, string>; from?: string } = {}) {
  return new Request(origin + path, { method: "POST", headers: {
    "content-type": "application/json", origin: options.from ?? origin,
    ...(options.admin ? { cookie: sessionCookie + "=" + newSession() } : {}),
    ...options.headers,
  }, body: typeof body === "string" ? body : JSON.stringify(body) });
}
async function parsed<T>(response: Response, status: number) {
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(status);
  return result.data as T;
}
async function submit(input = example(), failure = false) {
  return parsed<AllocationResult>(await lead(post("/api/leads", input, failure ? {
    admin: true, headers: { "x-prowider-notification": "fail" },
  } : {})), 201);
}
async function payment(providerId: number) {
  return parsed<{ paymentId: string; status: string }>(await subscribe(post("/api/subscribe", { providerId }, { admin: true })), 201);
}
function event(paymentId: string, status: PaymentEvent["status"] = "SUCCESS"): PaymentEvent {
  return { paymentId, eventId: randomUUID(), status };
}
function callback(value: PaymentEvent, signature?: string) {
  const body = JSON.stringify(value);
  return webhook(post("/api/webhook/payment-success", body, { headers: { "x-webhook-signature": signature ?? signWebhook(body) } }));
}
async function assertInvariants() {
  expect((await database().pool.query(invariants)).rows).toEqual([]);
}
async function usage(providerId: number) {
  const { rows } = await database().pool.query<{ used_quota: number }>(
    "SELECT used_quota FROM provider_quota_periods WHERE provider_id = $1 ORDER BY period_start", [providerId],
  );
  return rows.map((row) => row.used_quota);
}

beforeAll(async () => {
  if (existsSync(".env.test.local")) process.loadEnvFile(".env.test.local");
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  testUrl = process.env.TEST_DATABASE_URL ?? "";
  const name = (value: string) => decodeURIComponent(new URL(value).pathname.slice(1));
  if (!testUrl || !/^[a-zA-Z0-9_]+_test$/.test(name(testUrl)) ||
    (process.env.DATABASE_URL && name(testUrl) === name(process.env.DATABASE_URL))) {
    throw new Error("TEST_DATABASE_URL must name a separate database ending in _test");
  }
  process.env.DATABASE_URL = testUrl;
  process.env.APP_ORIGIN = origin;
  process.env.ADMIN_PASSWORD = testPassword;
  process.env.SESSION_SECRET = "test-session-secret-".repeat(3);
  process.env.WEBHOOK_SECRET = "test-webhook-secret-".repeat(3);
  const verified = await database().pool.query<{ name: string }>("SELECT current_database() AS name");
  if (verified.rows[0].name !== name(testUrl)) throw new Error("Unexpected physical test database");
  await migrate(database().orm, { migrationsFolder: "drizzle" });
  ready = true;
}, 30000);

beforeEach(async () => {
  if (!ready) throw new Error("Test database not verified");
  await database().pool.query(`TRUNCATE notification_jobs, webhook_events, payments, subscriptions, lead_assignments,
    allocation_state, leads, provider_services, provider_quota_periods, providers, services, system_locks, request_windows`);
  await seed();
});
afterAll(async () => { if (ready) await database().pool.end(); });

describe("enquiries and allocation", () => {
  it("validates, saves, normalizes, and deduplicates enquiries per service including null", async () => {
    const input = example();
    expect((await lead(post("/api/leads", { ...input, mobileNumber: "invalid" }))).status).toBe(400);
    const saved = await submit({ ...input, mobileNumber: "+91 " + input.mobileNumber });
    expect(saved.status).toBe("ALLOCATED");
    expect((await lead(post("/api/leads", input))).status).toBe(409);
    expect((await submit({ ...input, serviceId: 2 })).providerIds).toContain(5);
    const pending = await submit({ ...input, serviceId: null });
    expect(pending).toMatchObject({ status: "PENDING", pendingReason: "SERVICE_REQUIRED", providerIds: [] });
    expect((await lead(post("/api/leads", { ...input, serviceId: null }))).status).toBe(409);
    expect((await retryAllocations(pending.leadId, 3))[0].providerIds).toEqual([1, 4, 2]);
    await assertInvariants();
  });

  it("allows only one concurrent enquiry for a normalized mobile and service", async () => {
    const input = example();
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => lead(post("/api/leads", {
      ...input, mobileNumber: index % 2 === 0 ? input.mobileNumber : "+91 " + input.mobileNumber,
    }))));
    expect(results.map((response) => response.status).sort()).toEqual([201, ...Array(7).fill(409)]);
    expect((await database().pool.query("SELECT id FROM leads")).rowCount).toBe(1);
    await assertInvariants();
  });

  it("allocates the required providers and rotates all optional providers fairly", async () => {
    const first = await submit(example(1));
    expect(first.providerIds).toEqual([1, 2, 3]);
    const fresh = new Pool({ connectionString: testUrl });
    try {
      expect((await fresh.query("SELECT rotation_cursor FROM allocation_state WHERE service_id = 1")).rows[0].rotation_cursor).toBe(2);
    } finally { await fresh.end(); }
    await seed();
    const second = await submit(example(1));
    const third = await submit(example(1));
    expect(second.providerIds).toEqual([1, 4, 2]);
    expect(third.providerIds).toEqual([1, 3, 4]);
    expect((await submit(example(2))).providerIds).toEqual([5, 6, 7]);
    expect((await submit(example(3))).providerIds).toEqual([1, 4, 2]);
    expect(await usage(1)).toEqual([4]);
    await assertInvariants();
  });

  it("skips inactive optional providers and recovers a lead once a mandatory provider returns", async () => {
    await setProviderActive(2, false);
    expect((await submit()).providerIds).toEqual([1, 3, 4]);
    await setProviderActive(3, false);
    const insufficient = await submit();
    expect(insufficient.pendingReason).toBe("INSUFFICIENT_OPTIONAL_PROVIDERS");
    await setProviderActive(1, false);
    const pending = await submit();
    expect(pending.pendingReason).toBe("MANDATORY_PROVIDER_INACTIVE:1");
    await assertInvariants();
    await setProviderActive(1, true);
    await setProviderActive(3, true);
    const [allocation] = await retryAllocations(pending.leadId);
    expect(allocation.providerIds).toEqual([1, 3, 4]);
    await Promise.all([retryAllocations(pending.leadId), retryAllocations(pending.leadId)]);
    expect(await usage(1)).toEqual([2]);
    await assertInvariants();
  });

  it("rolls back the enquiry, first assignment, quota, job and cursor if the second assignment fails", async () => {
    const pool = database().pool;
    await pool.query(`CREATE FUNCTION test_reject_second() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.provider_id = 2 THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER test_reject_second BEFORE INSERT ON lead_assignments
      FOR EACH ROW EXECUTE FUNCTION test_reject_second();`);
    const input = example();
    try {
      expect((await lead(post("/api/leads", input))).status).toBe(500);
      expect((await pool.query("SELECT id FROM leads")).rowCount).toBe(0);
      expect((await pool.query("SELECT id FROM notification_jobs")).rowCount).toBe(0);
      expect((await pool.query("SELECT rotation_cursor FROM allocation_state WHERE service_id = 1")).rows[0].rotation_cursor).toBe(0);
      expect(await usage(1)).toEqual([0]);
      await assertInvariants();
    } finally {
      await pool.query("DROP TRIGGER test_reject_second ON lead_assignments; DROP FUNCTION test_reject_second()");
    }
    expect((await submit(input)).providerIds).toEqual([1, 2, 3]);
  });
});

describe("concurrent capacity", () => {
  it("accepts 20 concurrent requests, allocates ten, and leaves ten entirely pending", async () => {
    const outcomes = await Promise.all(Array.from({ length: 20 }, () => submit()));
    expect(outcomes.filter((value) => value.status === "ALLOCATED")).toHaveLength(10);
    const pending = outcomes.filter((value) => value.status === "PENDING");
    expect(pending).toHaveLength(10);
    expect(pending.every((value) => value.pendingReason === "MANDATORY_PROVIDER_QUOTA_EXHAUSTED:1")).toBe(true);
    expect(await usage(1)).toEqual([10]);
    await assertInvariants();
  });

  it("shares provider quota across concurrent Service 1 and Service 3 allocations", async () => {
    const outcomes = await Promise.all(Array.from({ length: 20 }, (_, index) => submit(example(index % 2 ? 1 : 3))));
    expect(outcomes.filter((value) => value.status === "ALLOCATED")).toHaveLength(10);
    expect(await usage(1)).toEqual([10]);
    await assertInvariants();
  });

  it("keeps assignments consistent during a concurrent payment and mixed allocations", async () => {
    for (let i = 0; i < 8; i++) await submit();
    const pending = await payment(1);
    const work = Array.from({ length: 12 }, (_, index) => submit(example(index % 2 ? 1 : 3)));
    const webhookResponse = callback(event(pending.paymentId));
    await Promise.all(work);
    await parsed(await webhookResponse, 200);
    expect(await usage(1)).toHaveLength(2);
    expect((await usage(1)).every((used) => used <= 10)).toBe(true);
    await assertInvariants();
  });
});

describe("payments and security", () => {
  it("creates a pending payment and records failure without resetting quota", async () => {
    await submit();
    const pending = await payment(1);
    expect(pending.status).toBe("PENDING");
    expect(await usage(1)).toEqual([1]);
    expect((await database().pool.query("SELECT * FROM subscriptions")).rowCount).toBe(0);
    expect(await parsed(await callback(event(pending.paymentId, "FAILED")), 200)).toMatchObject({ status: "FAILED", outcome: "PROCESSED" });
    expect(await parsed(await callback(event(pending.paymentId)), 200)).toMatchObject({ status: "FAILED", outcome: "PAYMENT_FINALIZED" });
    expect(await usage(1)).toEqual([1]);
    expect((await database().pool.query("SELECT * FROM subscriptions")).rowCount).toBe(0);
  });

  it("starts a new paid period once across concurrent duplicate callbacks, replay and later events", async () => {
    await submit();
    const pending = await payment(1);
    const success = event(pending.paymentId);
    for (const signature of ["0".repeat(64), "invalid"]) expect((await callback(success, signature)).status).toBe(401);
    expect((await webhook(post("/api/webhook/payment-success", success))).status).toBe(401);
    expect((await database().pool.query("SELECT * FROM webhook_events")).rowCount).toBe(0);
    const callbacks = await Promise.all(Array.from({ length: 8 }, () => callback(success)));
    const outputs = await Promise.all(callbacks.map((response) => parsed<{ outcome: string }>(response, 200)));
    expect(outputs.filter(({ outcome }) => outcome === "PROCESSED")).toHaveLength(1);
    expect(outputs.filter(({ outcome }) => outcome === "DUPLICATE_EVENT")).toHaveLength(7);
    expect(await usage(1)).toEqual([1, 0]);
    await submit();
    expect(await parsed(await callback(event(pending.paymentId)), 200)).toMatchObject({ outcome: "PAYMENT_FINALIZED", status: "SUCCESS" });
    expect(await parsed(await callback(event(pending.paymentId, "FAILED")), 200)).toMatchObject({ outcome: "PAYMENT_FINALIZED", status: "SUCCESS" });
    expect((await callback({ ...success, status: "FAILED" })).status).toBe(409);
    expect(await usage(1)).toEqual([1, 1]);
    expect((await database().pool.query("SELECT * FROM subscriptions WHERE status = 'ACTIVE'")).rowCount).toBe(1);
    await assertInvariants();
  });

  it("protects testing, payments, customer PII, and same-origin mutations", async () => {
    await submit();
    for (const response of [
      await dashboard(new Request(origin + "/api/dashboard")),
      await state(new Request(origin + "/api/test-tools/state")),
      await generate(post("/api/test-tools/generate", { count: 20, serviceId: 1 })),
      await subscribe(post("/api/subscribe", { providerId: 1 })),
    ]) {
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("Synthetic Customer");
    }
    expect((await subscribe(post("/api/subscribe", { providerId: 1 }, { admin: true, from: "https://other.example" }))).status).toBe(403);
    const session = await login(post("/api/auth/login", { password: testPassword }));
    expect(session.status).toBe(200);
    const cookie = session.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    const permitted = await dashboard(new Request(origin + "/api/dashboard?search=Synthetic", { headers: { cookie } }));
    expect(permitted.status).toBe(200);
    expect(await permitted.text()).toContain("Synthetic Customer");
  });
});

describe("notification recovery", () => {
  it("retains assignments across delivery failure and concurrent retries without charging quota again", async () => {
    const lead = await submit(example(), true);
    expect(lead.status).toBe("ALLOCATED");
    const jobs = (await database().pool.query("SELECT * FROM notification_jobs ORDER BY id")).rows;
    expect(jobs).toHaveLength(3);
    expect(jobs.every((job) => job.status === "FAILED" && job.retry_count === 1 && job.last_error)).toBe(true);
    const one = await Promise.all([retryNotifications(jobs[0].id), retryNotifications(jobs[0].id)]);
    expect(one.flat().filter((job) => job.status === "SENT")).toHaveLength(1);
    expect(await retryNotifications()).toHaveLength(2);
    const sent = (await database().pool.query("SELECT * FROM notification_jobs")).rows;
    expect(sent.every((job) => job.status === "SENT" && job.retry_count === 2 && job.last_error === null)).toBe(true);
    expect(await usage(1)).toEqual([1]);
    await assertInvariants();
  });
});
