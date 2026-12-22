import { createHash, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { database } from "@/db";
import { ApiError } from "./errors";

export async function rateLimit(request: Request, scope: "login" | "enquiry") {
  const forwarded = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") : null;
  const address = forwarded?.split(",")[0].trim().slice(0, 80) || "local";
  const key = scope + ":" + createHash("sha256").update(address).digest("hex");
  const db = database().orm;
  const result = await db.execute<{ hits: number }>(sql`
    INSERT INTO request_windows (key, hits, expires_at)
    VALUES (${key}, 1, statement_timestamp() + interval '1 minute')
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN request_windows.expires_at <= statement_timestamp() THEN 1 ELSE request_windows.hits + 1 END,
      expires_at = CASE WHEN request_windows.expires_at <= statement_timestamp()
        THEN statement_timestamp() + interval '1 minute' ELSE request_windows.expires_at END
    RETURNING hits
  `);
  if (randomInt(100) === 0) {
    await db.execute(sql`DELETE FROM request_windows WHERE expires_at < statement_timestamp() - interval '1 day'`);
  }
  if (result.rows[0].hits > (scope === "login" ? 10 : 60)) {
    throw new ApiError(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again.");
  }
}
