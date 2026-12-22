"use client";
import { useEffect, useRef, useState } from "react";
import { api, ClientError, post, shownError, type ApiEnvelope } from "@/lib/client-api";
import type { Enquiry, PaymentEvent } from "@/lib/validation";
import type { AllocationResult } from "@/services/allocation.service";
import type { getTestState } from "@/services/dashboard.service";
import { Badge, displayTime, pendingMessage } from "@/components/ui/status";

type State = Awaited<ReturnType<typeof getTestState>>;
type PaymentResult = {
  event: PaymentEvent; httpStatus: number;
  result: ApiEnvelope<{ outcome: string; status: string; paymentId: string }>;
};
type ActionResult = { action: string; value?: unknown; error?: string };

function ServicePicker({ service, setService }: { service: number; setService: (id: number) => void }) {
  return <select className="control" value={service} onChange={(event) => setService(Number(event.target.value))}>
    {[1, 2, 3].map((id) => <option key={id} value={id}>Service {id}</option>)}
  </select>;
}

export function TestPanel() {
  const [state, setState] = useState<State>();
  const [stateError, setStateError] = useState("");
  const [action, setAction] = useState("");
  const running = useRef(false);
  const [result, setResult] = useState<ActionResult>();
  const [service, setService] = useState(1);
  const [provider, setProvider] = useState(1);
  const [selectedPaymentId, setSelectedPaymentId] = useState("");
  const [lastValidEvent, setLastValidEvent] = useState<PaymentEvent>();
  const resultRegion = useRef<HTMLDivElement>(null);

  async function refresh(signal?: AbortSignal) {
    try {
      const data = await api<State>("/api/test-tools/state", { signal });
      if (!signal?.aborted) { setState(data); setStateError(""); }
    } catch (error) {
      if (!signal?.aborted) setStateError(shownError(error));
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void api<State>("/api/test-tools/state", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState(data); })
      .catch((error) => { if (!controller.signal.aborted) setStateError(shownError(error)); });
    return () => controller.abort();
  }, []);

  async function run(label: string, operation: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true;
    setAction(label);
    setResult(undefined);
    try { setResult({ action: label, value: await operation() }); }
    catch (error) { setResult({ action: label, error: shownError(error) }); }
    finally {
      await refresh();
      running.current = false;
      setAction("");
      resultRegion.current?.scrollIntoView({ block: "nearest" });
    }
  }

  async function generate(count: number, mode: "unique" | "duplicate" | "different-service", fail = false) {
    const { enquiries } = await post<{ enquiries: Enquiry[] }>("/api/test-tools/generate", { serviceId: service, count, mode });
    const started = performance.now();
    const outcomes = await Promise.allSettled(enquiries.map((enquiry) => post<AllocationResult>("/api/leads", enquiry,
      fail ? { "x-prowider-notification": "fail" } : undefined)));
    const saved: AllocationResult[] = [];
    const errors: string[] = [];
    let duplicates = 0;
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") saved.push(outcome.value);
      else if (outcome.reason instanceof ClientError && outcome.reason.code === "DUPLICATE_ENQUIRY") duplicates++;
      else errors.push(shownError(outcome.reason));
    }
    return {
      requested: enquiries.length, successful: saved.length,
      allocated: saved.filter((entry) => entry.status === "ALLOCATED").length,
      pending: saved.filter((entry) => entry.status === "PENDING").length,
      duplicateRejections: duplicates, unexpectedFailures: errors.length, durationMs: Math.round(performance.now() - started),
      errors, enquiries: saved,
    };
  }

  const busy = Boolean(action);
  const providerPayments = state?.payments.filter(({ payment }) => payment.providerId === provider) ?? [];
  const selectedPayment = providerPayments.find(({ payment }) => payment.id === selectedPaymentId)?.payment ?? providerPayments[0]?.payment;
  async function simulate(status: PaymentEvent["status"], options?: { event?: PaymentEvent; invalidSignature?: boolean }) {
    const paymentId = options?.event?.paymentId ?? selectedPayment?.id;
    if (!paymentId) throw new Error("Select a payment.");
    const result = await post<PaymentResult>("/api/test-tools/payments", {
      paymentId, status, eventId: options?.event?.eventId, invalidSignature: options?.invalidSignature ?? false,
    });
    if (result.result.success) setLastValidEvent(result.event);
    return result;
  }

  return <>
    <section className="panel grid gap-4 sm:grid-cols-2">
      <label className="field">Service for lead tests<ServicePicker service={service} setService={setService} /></label>
      <label className="field">Provider for payment tests<select className="control" value={provider}
        onChange={(event) => { setProvider(Number(event.target.value)); setSelectedPaymentId(""); setLastValidEvent(undefined); }}>
        {Array.from({ length: 8 }, (_, index) => <option key={index + 1} value={index + 1}>Provider {index + 1}</option>)}
      </select></label>
    </section>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="panel space-y-4">
        <h2>Lead generation</h2>
        <p className="muted text-sm">Each synthetic enquiry is submitted to the public lead API. Batch requests run concurrently.</p>
        <div className="flex flex-wrap gap-2">
          <button className="button primary" disabled={busy} onClick={() => run("Generate one lead", () => generate(1, "unique"))}>Generate 1 lead</button>
          {[10, 20].map((count) => <button className="button" key={count} disabled={busy}
            onClick={() => run("Concurrent batch of " + count, () => generate(count, "unique"))}>Generate {count} simultaneous leads</button>)}
          <button className="button" disabled={busy} onClick={() => run("Duplicate mobile and service", () => generate(2, "duplicate"))}>Test duplicate mobile and service</button>
          <button className="button" disabled={busy} onClick={() => run("Same mobile, different service", () => generate(2, "different-service"))}>Test same mobile with different service</button>
        </div>
      </section>
      <section className="panel space-y-4">
        <h2>Payment simulation</h2>
        <label className="field">Payment<select className="control" value={selectedPayment?.id ?? ""}
          onChange={(event) => setSelectedPaymentId(event.target.value)}>
          {!providerPayments.length && <option value="">No payments for this provider</option>}
          {providerPayments.map(({ payment }) => <option key={payment.id} value={payment.id}>{payment.status} · {payment.id}</option>)}
        </select></label>
        <div className="flex flex-wrap gap-2">
          <button className="button primary" disabled={busy} onClick={() => run("Create pending payment", async () => {
            const payment = await post<{ paymentId: string }>("/api/subscribe", { providerId: provider });
            setSelectedPaymentId(payment.paymentId);
            return payment;
          })}>Create pending payment</button>
          <button className="button" disabled={busy || selectedPayment?.status !== "PENDING"} onClick={() => run("Successful payment", () => simulate("SUCCESS"))}>Simulate successful payment</button>
          <button className="button" disabled={busy || selectedPayment?.status !== "PENDING"} onClick={() => run("Failed payment", () => simulate("FAILED"))}>Simulate failed payment</button>
          <button className="button" disabled={busy || !lastValidEvent} onClick={() => {
            if (lastValidEvent) void run("Replay identical event", () => simulate(lastValidEvent.status, { event: lastValidEvent }));
          }}>Replay identical event</button>
          <button className="button" disabled={busy || selectedPayment?.status !== "SUCCESS"} onClick={() => run("Second success event for paid payment", () => simulate("SUCCESS"))}>Second event for paid payment</button>
          <button className="button" disabled={busy || !selectedPayment} onClick={() => run("Invalid signature", () => simulate("SUCCESS", { invalidSignature: true }))}>Simulate invalid signature</button>
        </div>
      </section>
    </div>
    <section className="panel space-y-3" aria-label="Latest action" ref={resultRegion}>
      <h2>Latest result</h2>
      <div role="status" aria-live="polite">
        {action ? <p className="muted">{action}…</p> : result ? <strong>{result.action}</strong> : <p className="muted">Run an action to see its result here.</p>}
      </div>
      {result?.error && <p className="notice error" role="alert">{result.error}</p>}
      {result?.value !== undefined && <pre className="max-h-72 overflow-auto rounded-lg bg-[#edf4f0] p-3 text-xs" tabIndex={0} aria-label="Action details">{JSON.stringify(result.value, null, 2)}</pre>}
    </section>
    {stateError && <p className="notice error" role="alert">{stateError} <button type="button" className="underline" onClick={() => refresh()}>Retry</button></p>}
    {!state && !stateError && <p className="muted" role="status">Loading database state…</p>}
    {state && <>
      <section className="panel space-y-3">
        <h2>Provider inspection</h2>
        <div className="scroll-table" tabIndex={0} aria-label="Provider quotas">
          <table className="min-w-[630px]"><thead><tr><th>Provider</th><th>Status</th><th>Used / monthly quota</th><th>Remaining</th><th>Subscription</th><th>Action</th></tr></thead>
            <tbody>{state.providers.map((row) => <tr key={row.id}><td>{row.name}</td><td><Badge value={row.active ? "ACTIVE" : "INACTIVE"} /></td>
              <td>{row.used} / {row.monthlyQuota}</td><td>{row.remaining}</td><td><Badge value={row.subscription} /></td>
              <td><button className="button" disabled={busy} onClick={() => run((row.active ? "Deactivate " : "Activate ") + row.name,
                () => post("/api/test-tools/providers", { providerId: row.id, active: !row.active }))}>{row.active ? "Deactivate" : "Activate"}</button></td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2>Pending allocations</h2>
          <button className="button" disabled={busy || !state.pending.length}
            onClick={() => run("Retry pending allocations", () => post("/api/test-tools/retry-allocations", {}))}>Retry pending allocations</button>
        </div>
        {state.pending.length ? <ul className="divide-y divide-[var(--border)]">
          {state.pending.map((lead) => <li key={lead.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0"><p className="font-semibold">{lead.serviceId ? "Service " + lead.serviceId : "No service selected"}</p>
              <p className="muted text-sm">{pendingMessage(lead.pendingReason)}</p><code className="text-xs">{lead.id}</code></div>
            <button className="button" disabled={busy} onClick={() => run("Retry selected lead", () => post("/api/test-tools/retry-allocations", {
              id: lead.id, serviceId: lead.serviceId === null ? service : undefined,
            }))}>{lead.serviceId === null ? "Assign Service " + service + " and retry" : "Retry lead"}</button>
          </li>)}
        </ul> : <p className="muted">No enquiries are waiting for allocation.</p>}
      </section>
      <section className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2>Notification recovery</h2>
          <div className="flex flex-wrap gap-2">
            <button className="button" disabled={busy} onClick={() => run("Simulated notification failure", () => generate(1, "unique", true))}>Simulate notification failure</button>
            <button className="button" disabled={busy || !state.jobs.length}
              onClick={() => run("Retry notification jobs", () => post("/api/test-tools/retry-notifications", {}))}>Retry failed and pending jobs</button>
          </div>
        </div>
        <p className="muted text-sm">The failure simulation creates a synthetic enquiry. Jobs are created only if it can be allocated.</p>
        {state.jobs.length ? <ul className="divide-y divide-[var(--border)]">
          {state.jobs.map((job) => <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={job.id}>
            <div className="space-y-1"><Badge value={job.status} /><p className="text-sm">{job.retryCount} attempts · {job.lastError ?? "Awaiting delivery"}</p><code className="text-xs">{job.id}</code></div>
            <button className="button" disabled={busy} onClick={() => run("Retry notification", () => post("/api/test-tools/retry-notifications", { id: job.id }))}>Retry notification</button>
          </li>)}
        </ul> : <p className="muted">No notifications need recovery.</p>}
      </section>
      <section className="panel space-y-4">
        <h2>Recent payment and webhook history</h2>
        {state.payments.length ? <div className="scroll-table" tabIndex={0} aria-label="Payment history">
          <table className="min-w-[620px]"><thead><tr><th>Provider</th><th>Payment ID</th><th>Status</th><th>Created (IST)</th></tr></thead>
            <tbody>{state.payments.map(({ payment, providerName }) => <tr key={payment.id}><td>{providerName}</td><td><code>{payment.id}</code></td><td><Badge value={payment.status} /></td><td>{displayTime(payment.createdAt)}</td></tr>)}</tbody>
          </table>
        </div> : <p className="muted">No payments have been created.</p>}
        {state.events.length > 0 && <div className="scroll-table" tabIndex={0} aria-label="Webhook history">
          <table className="min-w-[660px]"><thead><tr><th>Event ID</th><th>Payment ID</th><th>Type</th><th>Processing</th></tr></thead>
            <tbody>{state.events.map((event) => <tr key={event.id}><td><code>{event.id}</code></td><td><code>{event.paymentId}</code></td><td>{event.type}</td><td><Badge value={event.status} /></td></tr>)}</tbody>
          </table>
        </div>}
      </section>
    </>}
  </>;
}
