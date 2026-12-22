export const runtime = "nodejs";
import { endpoint, ok } from "@/lib/errors";
import { listServices } from "@/services/dashboard.service";
export const GET = endpoint(async () => ok(await listServices()));
