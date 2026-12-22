import { leads } from "@/db/schema";
import { coordinated } from "@/db/transactions";
import { ApiError } from "@/lib/errors";
import type { Enquiry } from "@/lib/validation";
import { allocate, finishAllocation } from "./allocation.service";

export async function createLead(input: Enquiry, simulateFailure = false) {
  const work = await coordinated(async (tx) => {
    const [lead] = await tx.insert(leads).values({
      ...input, serviceId: input.serviceId ?? null,
      pendingReason: input.serviceId ? "AWAITING_ALLOCATION" : "SERVICE_REQUIRED",
    }).onConflictDoNothing().returning();
    if (!lead) throw new ApiError(409, "DUPLICATE_ENQUIRY", "An enquiry already exists for this mobile number and service.");
    return allocate(tx, lead);
  });
  return finishAllocation(work, simulateFailure);
}
