export const runtime = "nodejs";
import { requestSession, requireSameOrigin } from "@/lib/auth";
import { ApiError, endpoint, json, ok } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { enquiry } from "@/lib/validation";
import { createLead } from "@/services/lead.service";

export const POST = endpoint(async (request) => {
  const simulateFailure = request.headers.get("x-prowider-notification") === "fail";
  const admin = requestSession(request);
  if (simulateFailure) {
    if (!admin) throw new ApiError(401, "UNAUTHORIZED", "Sign in to simulate notification failure.");
    requireSameOrigin(request);
  }
  if (!admin) await rateLimit(request, "enquiry");
  return ok(await createLead(await json(request, enquiry), simulateFailure), 201);
});
