export const runtime = "nodejs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { ApiError, endpoint, json, ok } from "@/lib/errors";
import { paymentEvent } from "@/lib/validation";
import { signWebhook } from "@/lib/webhook";

const schema = z.strictObject({
  paymentId: z.uuid(), status: paymentEvent.shape.status,
  eventId: paymentEvent.shape.eventId.optional(), invalidSignature: z.boolean().default(false),
});
function webhookOrigin(request: Request) {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN).origin;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = new URL(request.url);
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return url.origin;
  throw new ApiError(503, "SIMULATOR_ORIGIN_REQUIRED", "Configure APP_ORIGIN for the webhook simulator.");
}

export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, schema);
  const event = { eventId: input.eventId ?? randomUUID(), paymentId: input.paymentId, status: input.status };
  const body = JSON.stringify(event);
  const response = await fetch(new URL("/api/webhook/payment-success", webhookOrigin(request)), {
    method: "POST", headers: {
      "content-type": "application/json",
      "x-webhook-signature": input.invalidSignature ? "0".repeat(64) : signWebhook(body),
    },
    body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
  });
  if (response.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new ApiError(502, "WEBHOOK_UNAVAILABLE", "The deployed webhook did not return a JSON response.");
  }
  const result: unknown = await response.json();
  return ok({ event, httpStatus: response.status, result });
});
