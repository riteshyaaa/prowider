export const runtime = "nodejs";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { endpoint, json, ok } from "@/lib/errors";
import { retrySelection } from "@/lib/validation";
import { retryNotifications } from "@/services/notification.service";
export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, retrySelection);
  return ok(await retryNotifications(input.id));
});
