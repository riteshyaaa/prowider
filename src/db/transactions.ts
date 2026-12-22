import { sql } from "drizzle-orm";
import { database, type Transaction } from "./index";

export function postgresError(error: unknown): { code?: string; constraint?: string } {
  if (typeof error !== "object" || error === null) return {};
  if ("code" in error) return error as { code?: string; constraint?: string };
  return "cause" in error ? postgresError(error.cause) : {};
}

export async function coordinated<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await database().orm.transaction(async (tx) => {
        const lock = await tx.execute(sql`SELECT name FROM system_locks WHERE name = 'allocation' FOR UPDATE`);
        if (lock.rowCount !== 1) throw new Error("Allocation coordination row is missing");
        return work(tx);
      });
    } catch (error) {
      if (attempt === 3 || !["40001", "40P01"].includes(postgresError(error).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}
