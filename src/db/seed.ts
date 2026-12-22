import { loadDatabaseEnvironment } from "../../scripts/db-environment";
import { sql } from "drizzle-orm";
import { database } from "./index";
import { allocationState, providers, providerServices, quotaPeriods, services, systemLocks } from "./schema";

export async function seed() {
  await database().orm.transaction(async (tx) => {
    await tx.insert(systemLocks).values({ name: "allocation" }).onConflictDoNothing();
    await tx.execute(sql`SELECT name FROM system_locks WHERE name = 'allocation' FOR UPDATE`);
    const serviceRows = [1, 2, 3].map((id) => ({ id, name: "Service " + id }));
    await tx.insert(services).values(serviceRows).onConflictDoNothing();
    const providerRows = Array.from({ length: 8 }, (_, index) => ({ id: index + 1, name: "Provider " + (index + 1) }));
    await tx.insert(providers).values(providerRows).onConflictDoNothing();
    await tx.insert(providerServices).values(providerRows.flatMap(({ id }) => [
      { providerId: id, serviceId: id <= 4 ? 1 : 2 }, { providerId: id, serviceId: 3 },
    ])).onConflictDoNothing();
    await tx.insert(allocationState).values(serviceRows.map(({ id }) => ({ serviceId: id }))).onConflictDoNothing();
    await tx.insert(quotaPeriods).select(sql`
      SELECT gen_random_uuid(), p.id, statement_timestamp(),
             ((statement_timestamp() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC',
             10, 0, statement_timestamp()
      FROM providers p WHERE p.id BETWEEN 1 AND 8
        AND NOT EXISTS (SELECT 1 FROM provider_quota_periods q WHERE q.provider_id = p.id)
    `);
  });
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/src/db/seed.ts")) {
  loadDatabaseEnvironment();
  seed().then(() => console.log("Seed complete")).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  }).finally(() => database().pool.end());
}
