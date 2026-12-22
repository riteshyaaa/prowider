import type { Metadata } from "next";
import { AdminHeading } from "@/components/ui/admin-heading";
import { TestPanel } from "@/components/testing/test-panel";
import { protectPage } from "@/lib/admin-page";
export const metadata: Metadata = { title: "Test tools" };
export default async function TestToolsPage() {
  await protectPage("/test-tools");
  return <div className="space-y-6">
    <AdminHeading title="Test tools" subtitle="Run assessment scenarios against the application and inspect their persisted results." />
    <TestPanel />
  </div>;
}
