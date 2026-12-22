"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { post, shownError } from "@/lib/client-api";

export function LoginForm({ next, demoPassword }: { next: string; demoPassword?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function fillFromLink() {
      const url = new URL(window.location.href);
      const password = new URLSearchParams(url.hash.slice(1)).get("evaluator-password");
      if (password === null) return;

      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
      if (passwordInput.current && password.length > 0 && password.length <= 256) {
        passwordInput.current.value = password;
      }
    }
    fillFromLink();
    window.addEventListener("hashchange", fillFromLink);
    return () => window.removeEventListener("hashchange", fillFromLink);
  }, []);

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
      <div className="grid gap-2">
        <label className="field">Evaluator password
          <input ref={passwordInput} className="control" name="password" type={visible ? "text" : "password"}
            autoComplete="current-password" required maxLength={256} />
        </label>
        <button className="justify-self-start text-sm font-semibold underline" type="button" onClick={() => setVisible(!visible)}>
          {visible ? "Hide password" : "Show password"}
        </button>
        {demoPassword && <div className="notice flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Demo password <code className="ml-1 font-semibold">{demoPassword}</code></span>
          <button className="font-semibold underline" type="button" onClick={() => {
            if (passwordInput.current) {
              passwordInput.current.value = demoPassword;
              passwordInput.current.focus();
            }
          }}>Use demo password</button>
        </div>}
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </section>;
}
