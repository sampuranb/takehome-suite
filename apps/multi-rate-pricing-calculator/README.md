# Multi-Rate Pricing Calculator

A full-stack Django 5.2 application for creating owner-private pricing documents with exact line discounts, taxes, immutable finalized snapshots, a REST/OpenAPI contract, and finalized-date reporting.

## Status and deployed URL

The application is containerized and locally verified. It has **not been published to a public host**, because no cloud account, domain, TLS configuration, public PostgreSQL service, or production Better Auth URL was supplied. Do not substitute a fabricated deployment URL.

Local URLs after startup:

- Application: <http://localhost:8000>
- API documentation: <http://localhost:8000/api/docs>
- Health/readiness: <http://localhost:8000/health>

## Architecture

The browser talks only to Django. Better Auth remains the sole identity and session authority; this application stores only its opaque user ID on pricing documents and never creates Django users, passwords, or identity sessions.

```mermaid
flowchart LR
    Browser["Browser: HTML, HTMX, or REST"] --> Middleware["Django security, CSRF, and routing"]
    Middleware --> Auth["Better Auth adapter"]
    Auth --> BetterAuth["External Better Auth service"]
    Middleware --> Forms["Django Forms or explicit Ninja Schemas"]
    Forms --> Services["Shared pricing services"]
    Services --> Calc["Decimal calculations and cent snapshots"]
    Services --> ORM["Django ORM transactions and row locks"]
    ORM --> Postgres["Application PostgreSQL"]
    Services --> HTML["Templates / named HTMX partials"]
    Services --> JSON["Explicit API response schemas"]
```

HTML writes follow:

```text
CSRF middleware → Better Auth decorator → Form → shared service
→ transaction.atomic → owned Document FOR UPDATE → draft guard
→ calculation/snapshots → commit → page or named partial
```

API writes follow:

```text
Ninja cookie CSRF → Better Auth → explicit Schema (extra fields forbidden)
→ shared service → same transaction/calculation path → response schema
```

Finalization follows:

```text
transaction.atomic → owned Document FOR UPDATE → draft/non-empty guards
→ LineItems FOR UPDATE → recalculate every line → aggregate rounded snapshots
→ save totals → set finalized → commit
```

Concurrent finalization is deterministic: the second transaction waits on the document row, reloads the committed finalized status, and receives a conflict.

## Exact pricing policy

- Money enters as decimal strings with at most two decimal places, then becomes integer cents.
- Rates enter as exact strings and become `Decimal`; rates are limited to `0..100` with at most four decimal places.
- Each line calculates in this order: quantity × unit price, fixed or percentage discount, discounted subtotal, tax on the discounted subtotal, then line total.
- Percentage discount and tax are rounded separately per line using `ROUND_HALF_UP` (midpoints away from zero).
- Document totals sum already-rounded line snapshots. They do not recalculate an aggregate percentage.
- A fixed discount above the line subtotal is rejected.
- Drafts are editable. Finalized documents are immutable in every service, HTML, and API mutation path.
- Reports include only finalized documents and sum their stored document snapshots.

Worked example:

| Line | Input | Subtotal | Discount | Tax | Total |
|---|---|---:|---:|---:|---:|
| Implementation | 2 × 100.00, fixed 20.00, tax 5% | 200.00 | 20.00 | 9.00 | 189.00 |
| Add-on | 1 × 50.00, tax 5% | 50.00 | 0.00 | 2.50 | 52.50 |
| Service | 1 × 200.00, discount 10%, tax 0% | 200.00 | 20.00 | 0.00 | 180.00 |
| **Document** | | **450.00** | **40.00** | **11.50** | **421.50** |

## Local development

Prerequisites: Python 3.10–3.14, `uv`, PostgreSQL 14+, and the sibling Better Auth service.

```bash
uv sync
export DJANGO_SECRET_KEY='replace-with-a-long-random-development-secret'
export DATABASE_URL='postgresql://pricing:pricing@localhost:5432/pricing'
export DJANGO_ALLOWED_HOSTS='localhost,127.0.0.1,testserver'
export DJANGO_DEBUG=true
export BETTER_AUTH_URL='http://127.0.0.1:3005'
uv run python manage.py migrate
uv run python manage.py runserver
```

The Better Auth service must trust the Django browser origin, for example `http://localhost:8000`. Cookie authentication is supported today; the adapter also forwards `Authorization` for future compatibility if the shared service enables Better Auth's bearer plugin.

## Docker Compose

Set secrets in the shell or a local `.env` file (excluded from the image context):

```bash
export POSTGRES_PASSWORD='replace-with-a-random-database-password'
export DJANGO_SECRET_KEY='replace-with-at-least-50-random-characters-for-production'
export BETTER_AUTH_URL='http://host.docker.internal:3005'
docker compose up --build
```

Compose starts PostgreSQL, runs migrations once, then starts the non-root web container. Better Auth is intentionally external and retains its separate database. `docker compose down` preserves PostgreSQL data; add `--volumes` only when you intentionally want to delete local data.

For hosted production set:

- `DATABASE_URL` to the private application PostgreSQL URL.
- `BETTER_AUTH_URL` to the private/HTTPS auth endpoint.
- `DJANGO_ALLOWED_HOSTS` and `DJANGO_CSRF_TRUSTED_ORIGINS` to the deployed host/origin.
- `DJANGO_CSRF_COOKIE_SECURE=true` and `DJANGO_SECURE_SSL_REDIRECT=true`.
- `DJANGO_TRUST_PROXY_HEADERS=true` only behind a proxy that strips and sets forwarded headers.
- HSTS only after every relevant subdomain is permanently HTTPS; then use `DJANGO_SECURE_HSTS_SECONDS=31536000` and deliberately decide include-subdomains/preload.

Do not expose PostgreSQL publicly. Supply secrets through the deployment platform rather than baking them into the image.

## Verification

```bash
uv run ruff format --check .
uv run ruff check .
uv run pytest
uv run python manage.py makemigrations --check --dry-run
uv run python manage.py check
DJANGO_DEBUG=false uv run python manage.py check --deploy
DJANGO_DEBUG=false uv run python manage.py collectstatic --noinput
docker compose config
docker build --check .
docker compose build
```

The browser lifecycle test expects a running application and Better Auth service:

```bash
npm ci
npx playwright install chromium
PRICING_BASE_URL=http://localhost:8000 \
  npm run test:e2e
```

It creates two unique accounts, builds the worked example, finalizes it, duplicates the finalized snapshot into an independent draft, proves HTML/API immutability, checks the report, and verifies tenant isolation.

## API

The OpenAPI document is at `/api/openapi.json`. Stable operations cover document CRUD, line creation/update/deletion, finalization, finalized-document duplication, and the finalized summary report. Explicit request schemas reject `owner_id`, status, identifiers, positions, timestamps, and every calculated field.

Status conventions:

- `401` missing/invalid authentication
- `403` failed CSRF for cookie-authenticated mutations
- `404` missing or foreign-owner resources
- `409` immutable/invalid lifecycle transition
- `422` request or pricing validation
- `503` Better Auth unavailable

## Data and scaling notes

- `(owner_id, created_at DESC)` supports the owned document list.
- `(owner_id, status, issue_date)` supports finalized inclusive date-range reports.
- `(document_id, position)` is unique and orders line items.
- PostgreSQL check constraints mirror money, quantity, rate, status, and discount-shape invariants.
- Django persistent database connections are disabled because the application runs under ASGI. For higher connection throughput, put PostgreSQL behind a bounded pooler instead of enabling thread-local `CONN_MAX_AGE`.
- Mutations serialize on the parent document row; this is simple and correct for document-sized workloads. Very high write contention could later use versioned optimistic concurrency, but financial snapshot visibility must remain explicit.
- The report is one aggregate query over document snapshots. If reporting volume becomes extreme, partitioning or materialized summaries can be considered without changing calculation truth.

## Deliberately deferred

Server-rendered PDF, email delivery, background jobs, and a client-side framework are intentionally out of scope. The printable view uses native browser printing and stored snapshots.
