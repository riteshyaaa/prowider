"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { post, shownError } from "@/lib/client-api";

export function AdminHeading({ title, subtitle }: { title: string; subtitle: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try { await post("/api/auth/logout", {}); router.replace("/login"); router.refresh(); }
    catch (error) { setError(shownError(error)); setBusy(false); }
  }
  return <header className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-2"><h1>{title}</h1><p className="muted">{subtitle}</p></div>
      <button className="button" disabled={busy} onClick={logout}>Sign out</button>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
  </header>;
}
