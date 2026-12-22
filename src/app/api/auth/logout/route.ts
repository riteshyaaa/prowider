export const runtime = "nodejs";
import { z } from "zod";
import { requireSameOrigin, sessionHeader } from "@/lib/auth";
import { endpoint, json, ok } from "@/lib/errors";

export const POST = endpoint(async (request) => {
  requireSameOrigin(request);
  await json(request, z.strictObject({}));
  const response = ok({ authenticated: false });
  response.headers.set("Set-Cookie", sessionHeader(request, ""));
  return response;
});
