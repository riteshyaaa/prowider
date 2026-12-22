export const runtime = "nodejs";
import { z } from "zod";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { endpoint, json, ok } from "@/lib/errors";
import { providerId } from "@/lib/validation";
import { createPayment } from "@/services/payment.service";

export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, z.strictObject({ providerId }));
  const payment = await createPayment(input.providerId);
  return ok(payment, payment.reused ? 200 : 201);
});
