import type { Metadata } from "next";
import { AdminHeading } from "@/components/ui/admin-heading";
import { Dashboard } from "@/components/dashboard/dashboard";
import { protectPage } from "@/lib/admin-page";
export const metadata: Metadata = { title: "Provider dashboard" };
export default async function DashboardPage() {
  await protectPage("/dashboard");
  return <div className="space-y-6">
    <AdminHeading title="Provider dashboard" subtitle="Enquiries, allocation activity, and provider capacity. Updates every 3 seconds." />
    <Dashboard />
  </div>;
}
