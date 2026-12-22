# Prowider

Prowider distributes customer enquiries to eligible service providers. It was built for the Book My Packers full-stack assessment.

| Page | Purpose |
| --- | --- |
| `/request-service` | Submit a customer enquiry |
| `/dashboard` | Review assignments and provider quotas |
| `/test-tools` | Simulate payments, generate test enquiries, and retry failed work |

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

Open `http://localhost:3000`. On Windows, with PostgreSQL tools on PATH, you can run `./scripts/bootstrap-local.ps1` before migrating. It creates an isolated local PostgreSQL cluster on port 55432 and generates `.env.local` if needed.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string for the application and default CLI operations |
| `TEST_DATABASE_URL` | Dedicated integration database. Its name must end in `_test` and differ from the application database name |
| `ADMIN_PASSWORD` | Password for evaluator sign-in |
| `SESSION_SECRET` | Independent random secret, at least 32 bytes |
| `WEBHOOK_SECRET` | Independent random webhook secret, at least 32 bytes |
| `APP_ORIGIN` | Canonical origin for browser mutations and the webhook simulator |
| `BROWSER_TEST_DATABASE_URL` | Optional browser-test URL. The runner accepts only loopback and the exact database name `prowider_browser_test` |

Generate each secret independently with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep credentials in environment variables.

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

Allocation locks the PostgreSQL coordination row, checks provider eligibility and capacity, and selects optional providers using a persisted round-robin cursor. A successful transaction creates three distinct assignments, charges quotas, creates notification jobs, and advances the cursor. If capacity is insufficient, the enquiry stays pending with zero assignments and the cursor stays in place.

The same lock serializes allocation, provider changes, and payment renewals. This protects quotas shared across services and bounds write throughput by the duration of the critical transaction. Serialization failures and deadlocks are retried up to three attempts.

PostgreSQL prevents duplicate enquiries for the same normalized mobile number and service. A separate unique index covers enquiries without a service. Those enquiries stay pending with `SERVICE_REQUIRED` until an evaluator selects a service.

Each provider starts with 10 leads of capacity, shared across its services. A successful new payment starts a fresh UTC calendar-month quota period and closes any active period. Previous usage and assignments stay in history. PostgreSQL prevents overlapping quota periods for the same provider.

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

The webhook verifies an HMAC-SHA256 signature over the raw request body before parsing it. A repeated event returns `DUPLICATE_EVENT`. Reusing an event ID with different payment data returns HTTP 409. A new event for an already finalized payment returns `PAYMENT_FINALIZED`. A failed payment preserves the existing quota.

Every assignment creates one outbox job in the same transaction. The simulator runs after commit. Each job tracks delivery attempts and the latest error. Retries claim the job with `SKIP LOCKED` and update only the job.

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
