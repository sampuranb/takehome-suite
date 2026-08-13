# Plan vs Actual Tracker

A full-stack React Router application for setting monthly spending targets, recording actual spend, comparing plan to actual, and irreversibly locking reconciled months.

## Status and deployed URL

The application is complete, containerized, and locally verified. A public URL is not included because this workspace has no authorized hosting account, hosted PostgreSQL database, public shared-auth endpoint, DNS, or reverse-proxy configuration. The local URL is <http://localhost:5175>.

## Architecture

- React Router 8 Framework Mode provides Node SSR, hydration, route loaders/actions, forms, resource routes, and automatic revalidation.
- PostgreSQL 17 stores application data; Drizzle ORM owns typed queries, transactions, schema, and committed migrations.
- The existing Better Auth service at port 3005 remains the sole identity and session authority. This app stores only its opaque `user.id` as `auth_user_id`.
- Zod validates canonical months, exact currency strings, intents, JSON payloads, and ranges.
- Monetary values are nonnegative safe integer cents. Reports use `BigInt` internally when aggregating and only cross the loader boundary after safe-range checks.
- Recharts renders the route-split monthly variance chart; the semantic report table and text series remain the accessible exact-value source.

Read path:

```text
browser → route loader → Better Auth session validation → owned Drizzle query
→ PostgreSQL → typed loader payload → SSR/component render
```

Write path:

```text
form or JSON request → same-origin/auth checks → Zod → shared service
→ PostgreSQL transaction/business guard → commit → loader revalidation/JSON
```

## Product decisions

- Locking is monthly, one-way, and enforced by every plan/actual service—not just hidden controls.
- A transaction-scoped PostgreSQL advisory lock serializes lock creation with writes even before a `month_locks` row exists. Actual moves guard both original and destination months in stable order.
- Missing actual entries are authoritative zero. Their variance is therefore `0 - plan`.
- When plan is zero, variance percentage is `N/A`; a numeric percentage is never divided by zero or rendered as NaN.
- Variance is `actual_cents - plan_cents`.
- Variance percentage is `(actual - plan) / plan × 100`, rounded to two percentage decimals with exact integer arithmetic and half away from zero.
- Categories are Unicode NFKC-normalized, whitespace-collapsed, and case-insensitively unique per user.
- Multiple actual entries may exist for one category/month; reports sum them.
- Report ranges are inclusive and capped at 60 months.

## Local setup

Prerequisites: Node.js 22.22+ (Node 24 LTS recommended), Docker, and the sibling shared auth service running at `http://localhost:3005` with `http://localhost:5175` in `TRUSTED_ORIGINS`.

```bash
npm ci
docker compose up --build
```

Compose starts application PostgreSQL, runs the committed Drizzle migration once, then starts the non-root SSR container. It preserves database data in `plan_actual_postgres_data`.

For a direct development server:

```bash
docker compose up -d postgres
export DATABASE_URL='postgresql://planactual:planactual@localhost:5436/planactual'
export BETTER_AUTH_URL='http://localhost:3005'
export VITE_AUTH_SERVER_URL='http://localhost:3005'
npm run db:migrate
npm run dev -- --host 127.0.0.1 --port 5175
```

## API

All routes require the Better Auth session cookie, return `Cache-Control: private, no-store`, and use the envelope `{ ok, data }` or `{ ok: false, error }`.

| Method | Route | Purpose |
|---|---|---|
| GET/POST | `/api/categories` | List/create categories |
| PATCH/DELETE | `/api/categories/:id` | Rename/delete an unused category |
| GET | `/api/plans?month=YYYY-MM` | List monthly targets |
| PUT | `/api/plans/:categoryId` | Create/update one monthly target |
| GET/POST | `/api/actuals` | List by query month/create an entry |
| PATCH/DELETE | `/api/actuals/:id` | Update/delete an entry |
| GET | `/api/locks?start=YYYY-MM&end=YYYY-MM` | List locks |
| PUT | `/api/locks/:month` | Idempotently lock a month |
| GET | `/api/report?start=YYYY-MM&end=YYYY-MM` | Authoritative report |

Expected statuses include `400` validation, `401` unauthenticated, `403` cross-origin mutation, tenant-safe `404`, `409` lock/conflict/category-in-use, `415` unsupported media type, and `503` authentication outage.

## Verification

```bash
npm run typecheck
npm test
npm run db:check
npm run build
docker compose config
docker compose up --build -d
npx playwright install chromium
PLAN_ACTUAL_BASE_URL=http://localhost:5175 npm run test:e2e
```

The browser flow creates two isolated accounts, reproduces the supplied Jan/Feb sample, verifies `$50,000` planned, `$45,100` actual, and `-$4,900 / -9.80%` weighted variance, locks January, proves a direct API write receives `409 MONTH_LOCKED`, and verifies the second tenant sees no first-tenant data.

## Scaling and production notes

- Composite tenant/category foreign keys prevent cross-owner associations even if service code regresses.
- `(auth_user_id, month, category_id)` indexes support monthly planning and report range scans; unique owner/category/month enforces one plan.
- Reports currently aggregate exact rows in a repeatable-read snapshot. For much larger workloads, retain these indexes and consider partitioning by month or refreshed materialized summaries while keeping source entries authoritative.
- Drizzle is pre-1.0, so versions are pinned and generated SQL must be reviewed on upgrades.
- The Recharts report chunk is deliberately route-split; it is the main browser bundle cost.
- `npm audit --omit=dev` reports zero production vulnerabilities. Drizzle Kit remains development-only and is excluded from the runtime image.

Production authentication should use a same-origin reverse proxy:

```text
https://tracker.example.com/api/auth/* → shared Better Auth
https://tracker.example.com/*          → this application
```

The proxy must preserve cookies, origin, raw request bodies, and all `Set-Cookie` headers. Set `VITE_AUTH_SERVER_URL` to the public tracker origin and `BETTER_AUTH_URL` to the internal auth origin. The shared auth owner must authorize the public origin. Direct unrelated-domain cookies are intentionally not assumed.

## Deliberately deferred

CSV import/export, drill-down views, fiscal-year selection, reversible locks, offline caching, materialized reporting, and automated high-contention race testing are outside this take-home scope. Before a high-scale production launch, add load/race suites, operational telemetry, backups/restore drills, rate limits, and a managed deployment pipeline.
