import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Prowider", template: "%s | Prowider" },
  description: "Customer enquiries and provider operations for the Prowider assessment.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>
    <header className="border-b border-[var(--border)] bg-white">
      <div className="wrap flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold">
          <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-[#136654] text-sm text-white">P</span>Prowider
        </Link>
        <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold">
          <Link href="/" className="hover:underline">Overview</Link>
          <Link href="/request-service" className="hover:underline">Request Service</Link>
          <Link href="/dashboard" className="hover:underline">Provider Dashboard</Link>
          <Link href="/test-tools" className="hover:underline">Test Tools</Link>
        </nav>
      </div>
    </header>
    <main className="wrap py-8 sm:py-12">{children}</main>
  </body></html>;
}
