import { createHmac, timingSafeEqual } from "node:crypto";
import { secret } from "./auth";

export function signWebhook(body: string | Uint8Array) {
  return createHmac("sha256", secret("WEBHOOK_SECRET")).update(body).digest("hex");
}
export function validWebhookSignature(body: Uint8Array, signature: string | null) {
  if (!signature || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(signWebhook(body), "hex"));
}
