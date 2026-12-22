import Link from "next/link";

export default function Overview() {
  return <div className="space-y-6">
    <section className="panel grid gap-5 border-t-4 border-t-[#136654] py-10 sm:py-14">
      <div className="eyebrow">Prowider</div>
      <h1>Customer enquiries and provider operations</h1>
      <p className="muted max-w-2xl">Submit a service request or sign in to review provider assignments, quota usage, and payment simulations.</p>
      <div className="flex flex-wrap gap-3">
        <Link className="button primary" href="/request-service">Request a service</Link>
        <Link className="button" href="/dashboard">Open provider dashboard</Link>
      </div>
    </section>
    <div className="grid gap-4 md:grid-cols-2">
      <section className="panel space-y-3"><h2>Provider dashboard</h2><p className="muted">Review received enquiries, quota usage, and service coverage across all eight providers.</p><Link className="font-bold text-[#136654] underline" href="/dashboard">View dashboard</Link></section>
      <section className="panel space-y-3"><h2>Evaluator test tools</h2><p className="muted">Run concurrent submissions, exercise signed payment callbacks, and retry pending work.</p><Link className="font-bold text-[#136654] underline" href="/test-tools">Open test tools</Link></section>
    </div>
  </div>;
}
