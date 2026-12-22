import type { Metadata } from "next";
import { LoginForm } from "@/components/forms/login";
export const metadata: Metadata = { title: "Evaluator sign-in" };
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <LoginForm next={next === "/test-tools" ? "/test-tools" : "/dashboard"} />;
}
