"use client";
import { useEffect, useState } from "react";
import { api, shownError } from "@/lib/client-api";
import type { getDashboard } from "@/services/dashboard.service";
import { Badge, displayTime } from "@/components/ui/status";

type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

export function Dashboard() {
  const [providerId, setProviderId] = useState("1");
  const [serviceId, setServiceId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ providerId, page: String(page) });
  if (serviceId) query.set("serviceId", serviceId);
  if (search.trim()) query.set("search", search.trim());
  const key = query.toString();
  const [snapshot, setSnapshot] = useState<{ key: string; data: DashboardData }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    async function poll() {
      if (inFlight) return;
      inFlight = true;
      try {
        const data = await api<DashboardData>("/api/dashboard?" + key, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setSnapshot({ key, data });
          setFailure(undefined);
        }
      } catch (error) {
        if (!controller.signal.aborted) setFailure({ key, message: shownError(error) });
      } finally { inFlight = false; }
    }
    void poll();
    const interval = setInterval(poll, 3000);
    return () => { clearInterval(interval); controller.abort(); };
  }, [key]);

  const data = snapshot?.data;
  const current = snapshot?.key === key ? snapshot.data : undefined;
  const selected = data?.providers.find((provider) => String(provider.id) === providerId);
  const error = failure?.key === key ? failure.message : "";
  const pages = current ? Math.max(1, Math.ceil(current.filteredTotal / current.pageSize)) : page;
  return <>
    {data && <div className="grid gap-3 sm:grid-cols-3">
      {([["Total enquiries", data.counts.total], ["Allocated enquiries", data.counts.allocated], ["Pending allocations", data.counts.pending]] as const)
        .map(([label, value]) => <div className="panel" key={label}><p className="muted text-sm font-semibold">{label}</p><p className="mt-2 text-3xl font-bold">{value}</p></div>)}
    </div>}
    {data && <section className="panel space-y-4">
      <h2>Provider quota utilization</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.providers.map((provider) => <button type="button" key={provider.id} aria-pressed={providerId === String(provider.id)}
          className={"rounded-lg border p-3 text-left " + (providerId === String(provider.id) ? "border-[#136654] bg-[#edf8f1]" : "border-[var(--border)]")}
          onClick={() => { setProviderId(String(provider.id)); setPage(1); }}>
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{provider.name}</strong><Badge value={provider.active ? "ACTIVE" : "INACTIVE"} /></div>
          <p className="muted mt-2 text-sm">{provider.services.join(", ")}</p>
          <progress aria-label={provider.name + " quota used"} value={provider.used} max={provider.monthlyQuota} />
          <p className="text-sm">{provider.used}/{provider.monthlyQuota} used · {provider.remaining} remaining</p>
          {!provider.periodEnd && <p className="muted text-xs">No current quota period</p>}
        </button>)}
      </div>
    </section>}
    <section className="panel space-y-4">
      <div className="space-y-1"><h2>{selected?.name ?? "Provider " + providerId} received leads</h2>
        {selected && <p className="muted text-sm">{selected.historical} historical leads · {selected.periodEnd ? "Current quota ends " + displayTime(selected.periodEnd) + " IST" : "No current quota period"}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="field">Provider<select className="control" value={providerId} onChange={(event) => { setProviderId(event.target.value); setPage(1); }}>
          {Array.from({ length: 8 }, (_, index) => <option key={index + 1} value={index + 1}>Provider {index + 1}</option>)}
        </select></label>
        <label className="field">Search<input type="search" className="control" placeholder="Name, mobile or city" maxLength={80} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></label>
        <label className="field">Service<select aria-label="Service" className="control" value={serviceId} onChange={(event) => { setServiceId(event.target.value); setPage(1); }}>
          <option value="">All services</option>{[1, 2, 3].map((service) => <option key={service} value={service}>Service {service}</option>)}
        </select></label>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {!current && !error && <p className="muted" role="status">Loading received leads…</p>}
      {current && (current.received.length > 0 ? <div className="scroll-table" tabIndex={0} aria-label="Received leads table">
        <table className="min-w-[730px]"><thead><tr>{["Customer", "Mobile", "City", "Service", "Description", "Received (IST)"].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>{current.received.map((row) => <tr key={row.id}><td>{row.customerName}</td><td>{row.mobileNumber}</td><td>{row.city}</td><td>{row.service}</td><td>{row.description}</td><td>{displayTime(row.assignedAt)}</td></tr>)}</tbody>
        </table>
      </div> : <p className="muted">No received leads match these filters.</p>)}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="muted text-sm">{current ? current.filteredTotal + " matching · " : ""}Page {page} of {pages}</p>
        <div className="flex gap-2">
          <button className="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button className="button" disabled={!current || page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>
    </section>
  </>;
}
