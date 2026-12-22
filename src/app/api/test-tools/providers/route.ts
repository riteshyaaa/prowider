export const runtime = "nodejs";
import { z } from "zod";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { endpoint, json, ok } from "@/lib/errors";
import { providerId } from "@/lib/validation";
import { setProviderActive } from "@/services/allocation.service";
export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, z.strictObject({ providerId, active: z.boolean() }));
  return ok(await setProviderActive(input.providerId, input.active));
});
