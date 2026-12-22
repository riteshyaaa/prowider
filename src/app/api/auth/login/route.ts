export const runtime = "nodejs";
import { z } from "zod";
import { newSession, requireSameOrigin, sessionHeader, validPassword } from "@/lib/auth";
import { ApiError, endpoint, json, ok } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.strictObject({ password: z.string().min(1).max(256) });
export const POST = endpoint(async (request) => {
  requireSameOrigin(request);
  await rateLimit(request, "login");
  const { password } = await json(request, schema);
  if (!validPassword(password)) throw new ApiError(401, "INVALID_LOGIN", "Incorrect evaluator password.");
  const response = ok({ authenticated: true });
  response.headers.set("Set-Cookie", sessionHeader(request, newSession()));
  return response;
});
