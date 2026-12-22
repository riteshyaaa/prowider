import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { chromium, type Page } from "playwright";
import { database } from "../../src/db";
import { seed } from "../../src/db/seed";

const origin = "http://127.0.0.1:3107";
const password = "browser-smoke-password";
const paths = [".env.test.local", ".env.local"];
for (const path of paths) if (existsSync(path)) process.loadEnvFile(path);

async function visible(page: Page, value: string | RegExp) {
  await page.getByText(value, { exact: typeof value === "string" }).first().waitFor();
}
async function result(page: Page, button: string) {
  const section = page.getByRole("region", { name: "Latest action" });
  const previous = await section.locator("pre").textContent({ timeout: 250 }).catch(() => null);
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.waitForFunction((old) => {
    const details = document.querySelector('[aria-label="Action details"]');
    return details?.textContent && details.textContent !== old;
  }, previous);
  return JSON.parse(await section.locator("pre").innerText());
}

async function main() {
  assert.ok(existsSync(".next/BUILD_ID"), "Run npm run build first");
  const defaultUrl = "postgresql://prowider@127.0.0.1:55432/prowider_browser_test";
  const browserUrl = new URL(process.env.BROWSER_TEST_DATABASE_URL ?? defaultUrl);
  assert.equal(browserUrl.hostname, "127.0.0.1", "Browser smoke tests reset a loopback database only");
  assert.equal(browserUrl.pathname, "/prowider_browser_test");
  assert.notEqual(process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname : "", browserUrl.pathname);
  process.env.DATABASE_URL = browserUrl.toString();
  process.env.APP_ORIGIN = origin;
  process.env.ADMIN_PASSWORD = password;
  process.env.SESSION_SECRET = "browser-session-secret-".repeat(3);
  process.env.WEBHOOK_SECRET = "browser-webhook-secret-".repeat(3);
  const { orm, pool } = database();
  try {
    assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name, "prowider_browser_test");
    await migrate(orm, { migrationsFolder: "drizzle" });
    await pool.query(`TRUNCATE notification_jobs, webhook_events, payments, subscriptions, lead_assignments,
      allocation_state, leads, provider_services, provider_quota_periods, providers, services, system_locks, request_windows`);
    await seed();
    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3107"],
      { stdio: "inherit", windowsHide: true });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        if (server.exitCode !== null) throw new Error("Next.js exited before becoming ready");
        const response = await fetch(origin + "/api/health").catch(() => null);
        if (response?.ok) { ready = true; break; }
        await setTimeout(200);
      }
      assert.ok(ready, "Production server did not become ready");
      const browser = await chromium.launch({ headless: true });
      try {
        const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
        const errors: string[] = [];
        context.on("weberror", (error) => errors.push(error.error().message));
        context.on("console", (message) => {
          if (message.type() === "error" && !/Failed to load resource.*(401|409)/.test(message.text())) errors.push(message.text());
        });
        const unexpected: string[] = [];
        context.on("response", (response) => {
          if (response.status() >= 400 && ![401, 409].includes(response.status())) unexpected.push(response.status() + " " + response.url());
        });
        const dashboard = await context.newPage();
        await dashboard.goto(origin + "/dashboard");
        assert.match(dashboard.url(), /\/login/);
        assert.equal((await context.request.get(origin + "/api/dashboard")).status(), 401);
        assert.equal((await context.request.get(origin + "/api/test-tools/state")).status(), 401);
        await dashboard.goto(dashboard.url() + "#evaluator-password=" + encodeURIComponent(password));
        await dashboard.waitForURL((url) => url.pathname === "/login" && url.hash === "");
        const passwordInput = dashboard.getByLabel("Evaluator password");
        assert.equal(await passwordInput.inputValue(), password);
        assert.equal(await passwordInput.getAttribute("type"), "password");
        await dashboard.getByRole("button", { name: "Show password" }).click();
        assert.equal(await passwordInput.getAttribute("type"), "text");
        await dashboard.getByRole("button", { name: "Hide password" }).click();
        await dashboard.getByRole("button", { name: "Sign in", exact: true }).click();
        await dashboard.waitForURL("**/dashboard");
        await visible(dashboard, "No received leads match these filters.");
        await dashboard.getByLabel("Search").fill("Browser Assessment");
        await dashboard.getByLabel("Service", { exact: true }).selectOption("1");

        const enquiry = await context.newPage();
        await enquiry.goto(origin + "/request-service");
        await enquiry.getByRole("button", { name: "Submit enquiry" }).click();
        await visible(enquiry, "Enter your name.");
        async function fillEnquiry() {
          await enquiry.getByLabel("Customer name").fill("Browser Assessment");
          await enquiry.getByLabel("Mobile number").fill("+91 68888 00001");
          await enquiry.getByLabel("City").fill("Pune");
          await enquiry.getByLabel("Service type (optional)").selectOption("1");
          await enquiry.getByLabel("Description of requirement").fill("Synthetic browser smoke request for a local apartment move.");
          await enquiry.getByRole("button", { name: "Submit enquiry" }).click();
        }
        await fillEnquiry();
        await visible(enquiry, "Enquiry submitted and assigned to three providers.");
        await visible(dashboard, "Browser Assessment");
        assert.equal(await dashboard.getByLabel("Search").inputValue(), "Browser Assessment");
        assert.equal(await dashboard.getByLabel("Service", { exact: true }).inputValue(), "1");
        await visible(dashboard, "1/10 used · 9 remaining");
        const initial = (await pool.query("SELECT provider_id FROM lead_assignments ORDER BY provider_id")).rows;
        assert.deepEqual(initial.map((row) => row.provider_id), [1, 2, 3]);
        await fillEnquiry();
        await visible(enquiry, "An enquiry already exists for this mobile number and service.");

        const tools = await context.newPage();
        await tools.goto(origin + "/test-tools");
        await visible(tools, "Provider inspection");
        assert.equal((await result(tools, "Test duplicate mobile and service")).duplicateRejections, 1);
        const other = await result(tools, "Test same mobile with different service");
        assert.equal(other.successful, 2);
        const failedJobs = await result(tools, "Simulate notification failure");
        assert.equal(failedJobs.allocated, 1);
        await visible(tools, /Simulated email delivery failure/);
        const one = await result(tools, "Retry failed and pending jobs");
        assert.equal(one.filter((job: { status: string }) => job.status === "SENT").length, 3);

        let inFlight = 0;
        let peak = 0;
        let submitted = 0;
        tools.on("request", (request) => {
          if (request.url().endsWith("/api/leads")) { submitted++; peak = Math.max(peak, ++inFlight); }
        });
        tools.on("requestfinished", (request) => { if (request.url().endsWith("/api/leads")) inFlight--; });
        const batch = await result(tools, "Generate 20 simultaneous leads");
        assert.equal(submitted, 20);
        assert.ok(peak > 1, "Requests must overlap");
        assert.equal(batch.successful, 20);
        assert.equal(batch.allocated + batch.pending, 20);
        assert.equal(batch.unexpectedFailures, 0);
        console.log("Browser concurrency:", JSON.stringify({ requested: 20, peakInFlight: peak, allocated: batch.allocated, pending: batch.pending, durationMs: batch.durationMs }));
        await visible(tools, /Required Provider 1 has used its quota/);

        await result(tools, "Create pending payment");
        const invalid = await result(tools, "Simulate invalid signature");
        assert.equal(invalid.httpStatus, 401);
        assert.equal(invalid.result.error.code, "INVALID_SIGNATURE");
        const success = await result(tools, "Simulate successful payment");
        assert.equal(success.result.data.outcome, "PROCESSED");
        const replay = await result(tools, "Replay identical event");
        assert.equal(replay.result.data.outcome, "DUPLICATE_EVENT");
        const freshEvent = await result(tools, "Second event for paid payment");
        assert.equal(freshEvent.result.data.outcome, "PAYMENT_FINALIZED");
        const retried = await result(tools, "Retry pending allocations");
        assert.ok(retried.some((item: AllocationResult) => item.status === "ALLOCATED"));
        await result(tools, "Create pending payment");
        const failed = await result(tools, "Simulate failed payment");
        assert.equal(failed.result.data.status, "FAILED");
        await dashboard.getByLabel("Search").fill("");
        await dashboard.getByRole("button", { name: "Next", exact: true }).click();
        await visible(dashboard, /Page 2 of 2/);
        await dashboard.waitForResponse((response) => response.url().includes("/api/dashboard?") &&
          new URL(response.url()).searchParams.get("page") === "2" && response.ok());
        await visible(dashboard, /Page 2 of 2/);
        assert.equal(await dashboard.getByLabel("Service", { exact: true }).inputValue(), "1");

        for (const page of [dashboard, enquiry, tools]) {
          await page.setViewportSize({ width: 390, height: 844 });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            "Horizontal viewport overflow on " + page.url());
        }
        assert.deepEqual((await pool.query(readFileSync("tests/invariants.sql", "utf8"))).rows, []);
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
        console.log("PASS production browser smoke: auth, two-tab polling, duplicate rules, concurrent HTTP, payments, allocation and notification recovery, mobile layout, SQL invariants.");
      } finally { await browser.close(); }
    } finally { server.kill(); }
  } finally { await pool.end(); }
}
type AllocationResult = { status: string };
main().catch((error) => { console.error(error); process.exitCode = 1; });
