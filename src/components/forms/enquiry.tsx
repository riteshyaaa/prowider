"use client";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { api, ClientError, post, shownError } from "@/lib/client-api";
import { enquiry } from "@/lib/validation";
import type { AllocationResult } from "@/services/allocation.service";

type Service = { id: number; name: string };
export function EnquiryForm() {
  const [catalog, setCatalog] = useState<Service[]>();
  const [catalogError, setCatalogError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [fields, setFields] = useState<Record<string, string[] | undefined>>({});
  const [error, setError] = useState("");
  const [result, setResult] = useState<AllocationResult>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<Service[]>("/api/services", { signal: controller.signal })
      .then(setCatalog).catch((error) => { if (!controller.signal.aborted) setCatalogError(shownError(error)); });
    return () => controller.abort();
  }, [catalogAttempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const service = data.get("serviceId");
    const parsed = enquiry.safeParse({ customerName: data.get("customerName"), mobileNumber: data.get("mobileNumber"),
      city: data.get("city"), serviceId: service ? Number(service) : null, description: data.get("description") });
    setError("");
    setResult(undefined);
    if (!parsed.success) { setFields(z.flattenError(parsed.error).fieldErrors); return; }
    setFields({});
    setBusy(true);
    try { setResult(await post<AllocationResult>("/api/leads", parsed.data)); form.reset(); }
    catch (error) {
      setError(shownError(error));
      if (error instanceof ClientError && error.fields) setFields(error.fields);
    } finally { setBusy(false); }
  }

  function errorFor(id: string) {
    return fields[id]?.[0] && <span id={id + "-error"} className="text-[#872727]">{fields[id]?.[0]}</span>;
  }
  function validation(id: string) {
    return { "aria-invalid": Boolean(fields[id]), "aria-describedby": fields[id] ? id + "-error" : undefined };
  }

  return <form className="panel grid gap-5" onSubmit={submit} noValidate>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="field">Customer name<input {...validation("customerName")} className="control" name="customerName" autoComplete="name" maxLength={80} required />{errorFor("customerName")}</label>
      <label className="field">Mobile number<input {...validation("mobileNumber")} className="control" name="mobileNumber" type="tel" autoComplete="tel" maxLength={24} placeholder="+91 98765 43210" required />{errorFor("mobileNumber")}</label>
      <label className="field">City<input {...validation("city")} className="control" name="city" autoComplete="address-level2" maxLength={80} required />{errorFor("city")}</label>
      <label className="field">Service type (optional)<select aria-label="Service type (optional)" {...validation("serviceId")} className="control" name="serviceId" disabled={!catalog}>
        <option value="">{catalog ? "Select a service" : catalogError ? "Services unavailable" : "Loading services…"}</option>
        {catalog?.map((service) => <option value={service.id} key={service.id}>{service.name}</option>)}
      </select>{errorFor("serviceId")}</label>
    </div>
    {catalogError && <div className="notice error" role="alert">{catalogError} <button type="button" className="underline" onClick={() => { setCatalogError(""); setCatalogAttempt((value) => value + 1); }}>Retry loading services</button></div>}
    <label className="field">Description of requirement<textarea {...validation("description")} className="control" name="description" rows={5} maxLength={1200} required />{errorFor("description")}</label>
    {error && <p className="notice error" role="alert">{error}</p>}
    {result && <div className={"notice space-y-1" + (result.status === "PENDING" ? " warning" : "")} role="status">
      <p>{result.status === "ALLOCATED" ? "Enquiry submitted and assigned to three providers." : "Enquiry submitted. " +
        (result.pendingReason === "SERVICE_REQUIRED" ? "Allocation is pending until a service is selected." : "Allocation is pending while provider capacity is reviewed.")}</p>
      <p className="text-sm">Reference {result.leadId}</p>
    </div>}
    <button className="button primary justify-self-start" disabled={busy}>{busy ? "Submitting…" : "Submit enquiry"}</button>
  </form>;
}
