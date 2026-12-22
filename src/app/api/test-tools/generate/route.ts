export const runtime = "nodejs";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { requireAdmin, requireSameOrigin } from "@/lib/auth";
import { endpoint, json, ok } from "@/lib/errors";
import { serviceId } from "@/lib/validation";

const schema = z.strictObject({
  serviceId, count: z.number().int().min(1).max(20),
  mode: z.enum(["unique", "duplicate", "different-service"]).default("unique"),
});
const names = ["Aarav Shah", "Meera Iyer", "Kabir Rao", "Ananya Jain", "Diya Patel", "Vivaan Gupta"];
const cities = ["Pune", "Bengaluru", "Ahmedabad", "Hyderabad", "Jaipur", "Mumbai"];
const requirements = [
  "Need help with a two-bedroom apartment move next weekend.",
  "Looking for a quote for packing furniture and household items.",
  "Need a weekday slot for transporting fragile office equipment.",
];
export const POST = endpoint(async (request) => {
  requireAdmin(request);
  requireSameOrigin(request);
  const input = await json(request, schema);
  const count = input.mode === "unique" ? input.count : 2;
  const phones = new Set<string>();
  while (phones.size < count) phones.add("6" + randomInt(100000000, 1000000000));
  const uniquePhones = [...phones];
  const enquiries = Array.from({ length: count }, (_, index) => ({
    customerName: names[randomInt(names.length)], city: cities[randomInt(cities.length)],
    description: requirements[randomInt(requirements.length)],
    mobileNumber: uniquePhones[input.mode === "unique" ? index : 0],
    serviceId: input.mode === "different-service" && index === 1 ? input.serviceId % 3 + 1 : input.serviceId,
  }));
  return ok({ enquiries });
});
