export const runtime = "nodejs";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { postgresError } from "@/db/transactions";
import { ApiError, endpoint, json, ok } from "@/lib/errors";
import { retrySelection, serviceId } from "@/lib/validation";
import { retryAllocations } from "@/services/allocation.service";
const schema = retrySelection.extend({ serviceId: serviceId.optional() }).refine((value) => !value.serviceId || value.id);
export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, schema);
  try { return ok(await retryAllocations(input.id, input.serviceId)); }
  catch (error) {
    if (postgresError(error).constraint === "leads_mobile_service_key") {
      throw new ApiError(409, "DUPLICATE_ENQUIRY", "An enquiry already exists for this mobile number and service.");
    }
    throw error;
  }
});
