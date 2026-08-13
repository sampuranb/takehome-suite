# Shared Better Auth server

One local authentication service for all three take-home applications. Users,
accounts, sessions, and verification records are stored in PostgreSQL.

## Run locally

Requirements: Node.js 22.13 or newer and Docker Desktop (or another PostgreSQL
server reachable through `DATABASE_URL`).

```bash
cp .env.example .env
# Replace BETTER_AUTH_SECRET with: openssl rand -base64 32
npm install
docker compose up -d postgres
npm run dev
```

This repository already has a development-only `.env`, so the service can be
started immediately with `npm run dev`. Never reuse that secret in production.

The server runs at `http://localhost:3005`:

- Health check: `GET /health`
- Better Auth API: `/api/auth/*`
- Authenticated session helper: `GET /api/session`

Better Auth's PostgreSQL migrations are applied automatically when the service
starts. The included Compose service persists database files in the named Docker
volume `better_auth_postgres_data`.

To stop the local database without deleting its data:

```bash
docker compose stop postgres
```

To use hosted PostgreSQL instead, set `DATABASE_URL` to the provider's connection
string and do not start the Compose service.

## Frontend integration

Install `better-auth` in each frontend and create an auth client. For React:

```ts
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  baseURL: "http://localhost:3005",
  fetchOptions: {
    credentials: "include",
  },
});
```

The three default frontend origins are:

- Multi-Rate Pricing Calculator: `http://localhost:5173`
- Orders and Settlements: `http://localhost:5174`
- Plan vs Actual Tracker: `http://localhost:5175`

Change `TRUSTED_ORIGINS` in `.env` if any frontend uses a different origin.

Example calls:

```ts
await authClient.signUp.email({
  name: "Example User",
  email: "user@example.com",
  password: "password123",
});

await authClient.signIn.email({
  email: "user@example.com",
  password: "password123",
});

const { data: session } = await authClient.getSession();
await authClient.signOut();
```

## Backend authorization

Each application backend should treat the authenticated Better Auth `user.id`
as its tenant key. To validate an incoming browser session, forward its `cookie`
header to the shared service:

```ts
const authResponse = await fetch("http://localhost:3005/api/auth/get-session", {
  headers: { cookie: request.headers.cookie ?? "" },
});

if (!authResponse.ok) {
  // Reject the application request as unauthenticated.
}

const session = await authResponse.json();
const ownerId = session.user.id;
```

Browser requests to each application backend must use `credentials: "include"`.

## Production note

Deploy the three frontends and auth service under a shared parent domain when
possible (for example, `pricing.example.com`, `orders.example.com`, and
`auth.example.com`). Configure HTTPS, a production secret, production trusted
origins, and Better Auth cross-subdomain cookies. If the applications live on
unrelated domains, proxy `/api/auth/*` through each frontend domain to avoid
browser third-party-cookie restrictions.
