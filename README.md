# Prowider

Prowider is a lead generation and allocation system for the Book My Packers full-stack assessment. Customers submit enquiries, eligible providers receive leads, and evaluators use a shared dashboard and testing panel to inspect and exercise the workflow.

## Local setup

Use Node.js 22 or 24 and PostgreSQL 17. Create a local application database and a separate integration database whose name ends in `_test`. PostgreSQL must support the `btree_gist` extension.

```sh
npm ci
cp .env.example .env.local
# Fill in .env.local
npm run db:migrate
npm run db:seed
npm run dev
```

Open `http://localhost:3000`. On Windows with PostgreSQL command-line tools on PATH, `./scripts/bootstrap-local.ps1` creates an independent loopback-only PostgreSQL cluster on port 55432, creates three dedicated local databases, and writes a local environment file with generated secrets if one does not already exist. Run the same migration and seed commands afterward. The bootstrap uses local trust authentication for its isolated demo cluster.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string for the application and default CLI operations |
| `TEST_DATABASE_URL` | Dedicated integration database. Its name must end in `_test` and differ from the application database name |
| `ADMIN_PASSWORD` | Shared evaluator password. Send it privately to reviewers |
| `SESSION_SECRET` | Independent random secret, at least 32 bytes |
| `WEBHOOK_SECRET` | Independent random webhook secret, at least 32 bytes |
| `APP_ORIGIN` | Canonical origin for browser mutations and the webhook simulator. Set it on the deployed project to the public URL, including `https://` |
| `BROWSER_TEST_DATABASE_URL` | Optional browser-test URL. The runner accepts only loopback and the exact database name `prowider_browser_test` |

Generate each secret independently with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep credentials in local environment files or Vercel Environment Variables.

`npm run db:migrate` applies committed Drizzle SQL migrations. `npm run db:seed` inserts Services 1–3, Providers 1–8, their coverage, rotation state, initial quota periods, and the coordination row. It preserves existing provider state, historical quotas, and rotation cursors. Run it explicitly after migrations. The app does not migrate or seed at startup.

## Architecture

Next.js App Router, React, strict TypeScript, Tailwind CSS, Zod, Drizzle ORM, `pg`, Node crypto, Vitest, and Playwright. The app and Node.js Route Handlers share one deployment.

```mermaid
flowchart LR
    Customer --> Enquiry[Enquiry form]
    Evaluator --> Dashboard[Dashboard and test tools]
    Enquiry --> Leads[Lead handler]
    Dashboard --> Admin[Authenticated handlers]
    Admin --> Webhook[HTTP payment webhook]
    Leads --> Allocation[Allocation and quota transaction]
    Webhook --> Payment[Payment and renewal transaction]
    Allocation --> DB[(PostgreSQL)]
    Payment --> DB
    Admin --> DB
    Allocation --> Outbox[Persisted notification outbox]
    Outbox --> Simulator[Post-commit email simulator]
```

```mermaid
erDiagram
    SERVICES ||--o{ PROVIDER_SERVICES : lists
    PROVIDERS ||--o{ PROVIDER_SERVICES : supports
    SERVICES o|--o{ LEADS : requests
    SERVICES ||--|| ALLOCATION_STATE : rotates
    LEADS ||--o{ LEAD_ASSIGNMENTS : receives
    PROVIDERS ||--o{ LEAD_ASSIGNMENTS : receives
    PROVIDERS ||--o{ PROVIDER_QUOTA_PERIODS : owns
    PROVIDER_QUOTA_PERIODS ||--o{ LEAD_ASSIGNMENTS : charges
    LEAD_ASSIGNMENTS ||--|| NOTIFICATION_JOBS : queues
    PROVIDERS ||--o{ SUBSCRIPTIONS : renews
    PROVIDERS ||--o{ PAYMENTS : requests
    SUBSCRIPTIONS o|--o| PAYMENTS : activated_by
    PAYMENTS ||--o{ WEBHOOK_EVENTS : records
    SYSTEM_LOCKS {
        text name PK
    }
    REQUEST_WINDOWS {
        text key PK
        integer hits
        timestamptz expires_at
    }
```

## Distribution and quotas

| Service | Required providers | Optional pool | Optional slots |
| --- | --- | --- | --- |
| 1 | 1 | 2, 3, 4 | 2 |
| 2 | 5 | 6, 7, 8 | 2 |
| 3 | 1, 4 | 2, 3, 5, 6, 7, 8 | 1 |

The transaction takes `SELECT ... FOR UPDATE` on the persistent `allocation` coordination row before creating or retrying a lead. It checks membership, activity and shared provider capacity, then scans the optional pool from the persisted cursor. A successful allocation advances the cursor to the position after the last selection. Ineligible entries are skipped and a pending allocation leaves the cursor unchanged.

Successful allocations insert exactly three distinct assignments, guard each quota increment against its limit, create three outbox jobs, and update the cursor and lead status in one transaction. An unavailable required provider or too few eligible optional providers leaves the enquiry pending with zero assignments. Rollback removes every effect of an unexpected failure. Only PostgreSQL serialization failures and deadlocks are retried, at most three attempts. Retries lock and recheck the lead so an existing assignment stays intact.

The global lock also coordinates provider state changes and payment renewals. It keeps concurrency logic auditable for eight providers, including providers shared across services. It serializes unrelated writes as well, so throughput is bounded by the duration of critical transactions. Polling and outbox transactions use independent reads and job row locks. Critical transactions have no network calls.

A mobile number is normalized to ten digits and stored as text. A database unique constraint covers mobile/service pairs, with a partial unique index for service-less enquiries. Service-less enquiries remain `PENDING` with `SERVICE_REQUIRED`; an evaluator can select a service while retrying that lead. The database protects duplicate creation even if requests arrive concurrently or bypass client validation. Unique assignment and outbox keys, foreign keys, quota checks, and transaction atomicity keep related records consistent under concurrent writes.

A paid month is a UTC timestamp interval, inclusive at its start and exclusive at its end. Its end is one UTC calendar month after the start, with PostgreSQL's calendar month-end handling. Seeds create a one-time initial period with 10 leads per provider and no paid subscription. Coverage expires when the period ends. A successful new payment closes any current period at the payment boundary and immediately starts a new quota of 10, even for an early renewal. This allows two genuinely different paid periods within a calendar month. It retains previous quota usage and assignments. A PostgreSQL exclusion constraint prevents overlapping periods per provider. Quotas are shared across all services a provider supports. Pending allocations are retried by the evaluator when capacity returns.

## API

All endpoints return a `{ success: true, data }` or `{ success: false, error: { code, message, fields? } }` envelope. JSON requests use `Content-Type: application/json`. Cookie-authenticated mutations require an exact same-origin `Origin` header. Dashboard and test responses use `Cache-Control: private, no-store`.

| Method and path | Access | Input and result |
| --- | --- | --- |
| GET `/api/health` | Public | Database connectivity, 200 or 503 |
| GET `/api/services` | Public | Seeded service IDs and names |
| POST `/api/leads` | Public | `customerName`, `mobileNumber`, `city`, optional `serviceId`, `description`. 201 returns `leadId`, status, pending reason and assigned provider IDs. 400 validation, 409 duplicate, 429 rate limit |
| POST `/api/auth/login` | Public, same origin | `password`. Sets the evaluator cookie on success |
| POST `/api/auth/logout` | Same origin | `{}`. Clears the evaluator cookie |
| GET `/api/dashboard` | Evaluator | `providerId`, optional `serviceId`, `search`, `page`, `pageSize` (max 20). Counts, quota summaries and assigned leads |
| POST `/api/subscribe` | Evaluator | `providerId`. 201 creates a pending payment, 200 returns the provider's existing pending payment |
| POST `/api/webhook/payment-success` | Signed webhook | `eventId`, `paymentId`, `status` (`SUCCESS` or `FAILED`). Requires `x-webhook-signature` |
| GET `/api/test-tools/state` | Evaluator | Providers, recent payment/event history, pending leads and open notification jobs |
| POST `/api/test-tools/generate` | Evaluator | `serviceId`, `count` (1–20) and optional `mode` (`unique`, `duplicate`, `different-service`). Returns synthetic inputs for parallel browser calls to the real lead API |
| POST `/api/test-tools/payments` | Evaluator | `paymentId`, `status` and optional `eventId` and `invalidSignature`. Returns the actual webhook HTTP status and response |
| POST `/api/test-tools/providers` | Evaluator | `providerId`, `active`. Persists the new eligibility state |
| POST `/api/test-tools/retry-allocations` | Evaluator | Optional `id`. Optional `serviceId` with `id` assigns a service to a service-less lead. An empty body object retries up to 20 pending leads with selected services |
| POST `/api/test-tools/retry-notifications` | Evaluator | Optional `id`. An empty body object retries up to 20 failed or undelivered jobs |

The shared session is signed and expires after eight hours. Its cookie is HTTP-only, SameSite=Lax, and Secure over HTTPS. Dashboard data includes customer contact details and is restricted to this shared evaluator session. The enquiry and login endpoints use short PostgreSQL rate-limit windows; instances share counters. Local development uses shared local counters and Vercel uses its forwarded address header.

## Payments and delivery

The webhook verifies the hexadecimal HMAC-SHA256 signature over the exact HTTP body using constant-time comparison before JSON parsing. The provider comes from the locked payment row. Valid events are recorded with unique external IDs. An identical event returns `DUPLICATE_EVENT`, an ID reused with different payment data returns 409, and a new event for a finalized payment is recorded as ignored and returns `PAYMENT_FINALIZED`. The first terminal result wins, including for a payment that failed. Failed payments preserve subscription and quota state. Payment creation reuses an existing pending payment for that provider. Starting a new payment after a terminal result is an intentional new payment.

Each assignment has a unique outbox job persisted in its allocation transaction. Delivery is simulated after commit. A job uses its own row lock with `SKIP LOCKED` and records attempts and the latest error. Retrying a failed job updates only that job. If the application exits after commit and before delivery, the pending job is available in the evaluator recovery panel. The simulator performs no external delivery. Actual email would need a delivery worker and provider-side idempotency to handle delivery followed by a database failure.

## Verification

```sh
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration
npm run build
npx playwright install chromium --only-shell
npm run test:browser
```

Integration tests reset only the verified, dedicated `_test` database. The browser runner resets only its separate loopback database, `prowider_browser_test`, and launches the production build on port 3107. Use `tests/invariants.sql` for a read-only invariant check. A healthy result has zero rows.

- Windows and PostgreSQL 17 verified 5 unit tests and 12 integration tests passing.
- Twenty concurrent same-service submissions yielded 10 allocations and 10 pending leads, with no partial assignments or quota overruns. Mixed-service and concurrent payment/allocation tests also passed.
- Eight concurrent copies of a successful webhook produced one processed event and seven idempotent replies. Missing, malformed and incorrect signatures were rejected, and later events preserved the payment's terminal state.
- Type checking, ESLint and the Next.js production build passed.
- A Playwright Chromium run against the production build passed two-tab polling, filter and pagination persistence, auth, payment simulations, recovery, and mobile layout. The 20-request browser batch overlapped all 20 requests and returned six allocations and 14 pending enquiries after earlier test actions had consumed quota. The SQL invariant check returned zero rows.

## Deploy to Vercel with Neon

The assessment Neon database has been migrated and seeded. Vercel deployment and live verification are pending.

1. For a fresh database, create a Neon project and database in a region close to the Vercel runtime. In the Neon Connect panel, copy the **direct** connection string into an ignored local file named `.env.neon` as `DATABASE_URL=...`. Use the database owner for the migration, which creates the `btree_gist` extension. Set `sslmode=verify-full` on both direct and pooled URLs to verify Neon's TLS certificate and hostname. The PostgreSQL driver requests channel binding when the server offers it. [Neon connection guide](https://neon.com/docs/connect/choose-connection) · [Neon TLS guide](https://neon.com/docs/connect/connect-securely)
2. Run `npm run db:migrate -- --env-file=.env.neon` followed by `npm run db:seed -- --env-file=.env.neon`. The explicit file selects the target without replacing your local development connection.
3. Import the GitHub repository into Vercel as a Next.js project. In Production Environment Variables, set `DATABASE_URL` to the Neon **pooled** connection string (hostname contains `-pooler`), set your evaluator password and two independent secrets, and set `APP_ORIGIN` to the public HTTPS origin evaluators will use. Deploy the main branch. Use separate credentials and databases if you enable preview deployments. [Vercel Git deployments](https://vercel.com/docs/git) · [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Neon pooling guide](https://neon.com/docs/connect/connection-pooling)
4. Check `/api/health` and confirm it returns `data.database: "ok"`. Sign in at the configured HTTPS origin, confirm the Secure cookie, and complete the walkthrough below using synthetic data. If Vercel Deployment Protection interposes authentication on the webhook, use an evaluator-accessible production alias or configure production access before running the simulator.
5. Share the verified live URL and GitHub access with the evaluator. Send the evaluator password privately.

## Five-minute evaluator walkthrough

1. Sign in to **Provider Dashboard** and leave it open. Open **Request Service** in a second tab. Submit a synthetic Service 1 enquiry. Watch Provider 1 receive it and its quota update at the next poll. Repeat with the same details to see duplicate rejection.
2. In **Test Tools**, run **Test same mobile with different service**, then **Generate 20 simultaneous leads**. Compare allocated and pending counts and inspect the provider quotas.
3. Select Provider 1, create a pending payment, and test an invalid signature. Simulate success, replay the identical event, and send a second event for the paid payment. Inspect the recorded events and verify the quota resets only once. Create another payment and simulate failure.
4. Retry pending enquiries after restoring capacity. To see the notification retry path with available capacity, choose Service 2 and simulate notification failure. If Provider 5 has no quota, renew it first. Retry an individual job or the batch and inspect the actual response.
5. Sign out and open the provider dashboard and testing panel again to confirm they require authentication.

## Assessment scope and limitations

This is an assessment application with a shared evaluator identity, simulated payment callbacks and simulated email. The test tools write real records and change quota or provider state, so use synthetic inputs and a dedicated demo database. The evaluator sees recent operational history and can retry up to 20 jobs or pending leads per action. A future multi-tenant deployment would need individual provider identities, stronger abuse controls, automated outbox delivery, and more granular transaction coordination.
