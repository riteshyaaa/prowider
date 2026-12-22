import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

function connect() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL, max: 5,
    enableChannelBinding: true,
    connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000,
  });
  pool.on("error", (error) => console.error("Idle PostgreSQL connection error", error.message));
  return { pool, orm: drizzle(pool) };
}
const shared = globalThis as typeof globalThis & { prowiderDb?: ReturnType<typeof connect> };
export const database = () => shared.prowiderDb ??= connect();
export type Transaction = Parameters<Parameters<ReturnType<typeof database>["orm"]["transaction"]>[0]>[0];
