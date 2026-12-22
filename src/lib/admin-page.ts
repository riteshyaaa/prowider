import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookie, validSession } from "./auth";

export async function protectPage(destination: "/dashboard" | "/test-tools") {
  if (!validSession((await cookies()).get(sessionCookie)?.value)) redirect("/login?next=" + destination);
}
