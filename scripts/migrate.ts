import { loadDatabaseEnvironment } from "./db-environment";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { database } from "../src/db";

loadDatabaseEnvironment();
async function main() {
  const { orm, pool } = database();
  try {
    await migrate(orm, { migrationsFolder: "drizzle" });
    console.log("Migrations applied");
  } finally {
    await pool.end();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
