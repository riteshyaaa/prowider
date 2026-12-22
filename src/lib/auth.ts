import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { ApiError } from "./errors";

export const sessionCookie = "prowider_session";
const sessionLifetime = 8 * 60 * 60;
export function secret(name: "ADMIN_PASSWORD" | "SESSION_SECRET" | "WEBHOOK_SECRET") {
  const value = process.env[name];
  if (!value || (name !== "ADMIN_PASSWORD" && Buffer.byteLength(value) < 32)) throw new Error(name + " is missing or too short");
  return value;
}
export function validPassword(password: string) {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(password), hash(secret("ADMIN_PASSWORD")));
}
function sessionSignature(payload: string) {
  return createHmac("sha256", secret("SESSION_SECRET")).update(payload).digest();
}
export function newSession() {
  const payload = (Math.floor(Date.now() / 1000) + sessionLifetime) + "." + randomUUID();
  return payload + "." + sessionSignature(payload).toString("hex");
}
export function validSession(token?: string) {
  if (!token || !/^\d{10}\.[0-9a-f-]{36}\.[0-9a-f]{64}$/.test(token)) return false;
  const [expiry, nonce, signature] = token.split(".");
  return Number(expiry) > Math.floor(Date.now() / 1000) &&
    timingSafeEqual(Buffer.from(signature, "hex"), sessionSignature(expiry + "." + nonce));
}
export function requestSession(request: Request) {
  const value = request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(sessionCookie + "="))?.slice(sessionCookie.length + 1);
  return validSession(value);
}
export function requireAdmin(request: Request) {
  if (!requestSession(request)) throw new ApiError(401, "UNAUTHORIZED", "Sign in to continue.");
}
export function requireSameOrigin(request: Request) {
  const expected = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : new URL(request.url).origin;
  if (request.headers.get("origin") !== expected) throw new ApiError(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
}
export function sessionHeader(request: Request, value: string) {
  const https = process.env.VERCEL === "1" || new URL(process.env.APP_ORIGIN || request.url).protocol === "https:";
  return sessionCookie + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    (value ? sessionLifetime : 0) + (https ? "; Secure" : "");
}
