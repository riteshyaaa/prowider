export const runtime = "nodejs";
import { requireAdmin } from "@/lib/auth";
import { endpoint, ok } from "@/lib/errors";
import { getTestState } from "@/services/dashboard.service";
export const GET = endpoint(async (request) => {
  requireAdmin(request);
  return ok(await getTestState());
});
