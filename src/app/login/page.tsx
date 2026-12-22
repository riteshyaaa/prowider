import type { Metadata } from "next";
import { headers } from "next/headers";
import { LoginForm } from "@/components/forms/login";
export const metadata: Metadata = { title: "Evaluator sign-in" };
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ next }, requestHeaders] = await Promise.all([searchParams, headers()]);
  const isAssignmentDemo = process.env.VERCEL_ENV === "production" &&
    requestHeaders.get("host") === "prowider-kappa.vercel.app";
  return <LoginForm
    next={next === "/test-tools" ? "/test-tools" : "/dashboard"}
    demoPassword={isAssignmentDemo ? process.env.ADMIN_PASSWORD : undefined}
  />;
}
