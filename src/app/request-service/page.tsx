import type { Metadata } from "next";
import { EnquiryForm } from "@/components/forms/enquiry";
export const metadata: Metadata = { title: "Request a service" };
export default function RequestService() {
  return <div className="mx-auto max-w-2xl space-y-5">
    <header className="space-y-2"><h1>Request a service</h1><p className="muted">Tell us what you need so we can route your enquiry to eligible providers.</p></header>
    <EnquiryForm />
  </div>;
}
