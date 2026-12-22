export const runtime = "nodejs";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { ApiError, endpoint, ok } from "@/lib/errors";
import { getDashboard } from "@/services/dashboard.service";

const query = z.object({
  providerId: z.coerce.number().int().min(1).max(8).default(1),
  serviceId: z.coerce.number().int().min(1).max(3).optional(),
  search: z.string().trim().max(80).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(20).default(10),
});

export const GET = endpoint(async (request) => {
  requireAdmin(request);
  const filters = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!filters.success) throw new ApiError(400, "INVALID_FILTERS", "Check the dashboard filters.");
  return ok(await getDashboard(filters.data));
});
