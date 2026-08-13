# Take-home application suite

One repository and one command start the complete take-home environment:

- **Orders and Settlements** — Rust, Leptos, Axum, SQLx
- **Plan vs Actual Tracker** — React Router, TypeScript, Drizzle
- **Multi-Rate Pricing Calculator** — Python, Django, Django Ninja
- **Shared authentication** — Better Auth, Express, PostgreSQL
- Four isolated PostgreSQL databases
- Automatic database migrations, readiness checks, and persistent volumes

No language toolchain is required on the host. Docker builds and runs every
component.

## Start locally

Requirements: Docker Desktop (or Docker Engine with Compose v2), OpenSSL, and
curl. Allocate at least **6 GB of memory** to Docker because the optimized Rust
and WebAssembly build is substantial.

macOS or Linux:

```sh
git clone https://github.com/sampuranb/takehome-suite.git
cd takehome-suite
./scripts/setup.sh
```

Windows PowerShell:

```powershell
git clone https://github.com/sampuranb/takehome-suite.git
cd takehome-suite
.\scripts\setup.ps1
```

The setup script:

1. Checks Docker and Compose.
2. Generates `.env` once with cryptographically random application and database secrets.
3. Validates the Compose model.
4. Builds the images sequentially to avoid exhausting Docker Desktop memory.
5. Starts PostgreSQL, runs migrations, and starts Better Auth and all three applications.
6. Checks all readiness endpoints and performs a real Better Auth registration/session test.
7. Removes the temporary verification account and prints the application URLs.

Default URLs:

| Service | URL |
| --- | --- |
| Better Auth | <http://localhost:3005> |
| Orders and Settlements | <http://localhost:5174> |
| Plan vs Actual Tracker | <http://localhost:5175> |
| Multi-Rate Pricing Calculator | <http://localhost:8000> |

Create an account in any application. The identity is shared, so the same email
and password work in all three applications. Browser sessions are intentionally
host-only; sign in once on each application origin.

## Everyday commands

```sh
# Re-run the idempotent setup without rebuilding images
./scripts/setup.sh --skip-build

# Verify health and account creation
./scripts/verify.sh --registration

# Show status and logs
docker compose ps
docker compose logs --tail=200

# Stop containers while preserving all database volumes
docker compose down

# Start them again with existing data
docker compose up -d --wait
```

The setup scripts never run `docker compose down -v`, truncate a table, replace
an existing `.env`, or overwrite persistent data.

## Port overrides

Set ports only on the first setup run:

```sh
AUTH_PORT=13005 ORDERS_PORT=15174 TRACKER_PORT=15175 PRICING_PORT=18000 \
  ./scripts/setup.sh
```

After `.env` exists, edit that file explicitly if ports must change. Re-running
setup preserves its secrets.

## Public HTTPS deployment

The optional Caddy overlay obtains and renews TLS certificates automatically.
Before using it:

1. Point four DNS records at the Docker host.
2. Allow inbound TCP 80/443 and UDP 443.
3. Run local setup once to generate `.env`.
4. Replace the example values for `ACME_EMAIL`, `AUTH_HOST`, `ORDERS_HOST`,
   `TRACKER_HOST`, and `PRICING_HOST` in `.env`.

Then run:

```sh
./scripts/setup.sh --proxy
```

or on Windows:

```powershell
.\scripts\setup.ps1 -Proxy
```

Application ports remain bound only to `127.0.0.1`; Caddy is the public entry
point. Database ports are never published. If Cloudflare proxies the records,
use **Full (strict)** SSL mode after the Caddy certificates are active.

## Data and backups

Each database uses its own named Docker volume. Production dumps and the live
demo-user database are deliberately not included in this public repository.

Create logical backups before upgrades:

```sh
mkdir -p backups
docker compose exec -T auth-db pg_dump -Fc -U auth auth > backups/auth.dump
docker compose exec -T orders-db pg_dump -Fc -U orders orders > backups/orders.dump
docker compose exec -T tracker-db pg_dump -Fc -U tracker tracker > backups/tracker.dump
docker compose exec -T pricing-db pg_dump -Fc -U pricing pricing > backups/pricing.dump
```

`backups/`, `*.dump`, and every `.env` file are ignored by Git.

## Architecture

All browser-facing traffic enters an application origin. Orders and Pricing
forward authentication server-side; Tracker proxies `/api/auth/*` to Better
Auth when Caddy is enabled. Each application stores only the opaque Better Auth
user ID in its own PostgreSQL database, preserving tenant isolation without
duplicating credentials.

The database networks are internal and isolated from one another. Only the
applications that own a database can reach it. Better Auth is shared over a
separate internal network.

See [SOURCE_VERSIONS.md](SOURCE_VERSIONS.md) for the exact upstream snapshots
included in this repository.
