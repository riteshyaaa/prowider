export const runtime = "nodejs";
import { database } from "@/db";
import { ApiError, endpoint, ok } from "@/lib/errors";
export const GET = endpoint(async () => {
  try { await database().pool.query("SELECT 1"); }
  catch { throw new ApiError(503, "DATABASE_UNAVAILABLE", "Database is unavailable."); }
  return ok({ database: "ok" });
});
