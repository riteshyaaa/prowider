export const runtime = "nodejs";
import { ApiError, endpoint, ok, parseBody, readBody } from "@/lib/errors";
import { paymentEvent } from "@/lib/validation";
import { validWebhookSignature } from "@/lib/webhook";
import { processPayment } from "@/services/payment.service";

export const POST = endpoint(async (request) => {
  const body = await readBody(request, 2048);
  if (!validWebhookSignature(body, request.headers.get("x-webhook-signature"))) {
    throw new ApiError(401, "INVALID_SIGNATURE", "Webhook signature is missing or invalid.");
  }
  return ok(await processPayment(parseBody(body, paymentEvent)));
});
