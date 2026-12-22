"use client";
import { useState, type FormEvent } from "react";
import { post, shownError } from "@/lib/client-api";

export function LoginForm({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await post("/api/auth/login", { password: new FormData(event.currentTarget).get("password") });
      window.location.assign(next);
    } catch (error) { setError(shownError(error)); setBusy(false); }
  }
  return <section className="panel mx-auto max-w-md space-y-5">
    <h1 className="text-3xl">Evaluator sign-in</h1>
    <p className="muted">Enter the shared password to access the dashboard and test tools.</p>
    <form onSubmit={signIn} className="grid gap-4">
      <label className="field">Evaluator password<input className="control" name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </section>;
}
