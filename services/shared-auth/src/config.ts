import "dotenv/config";

function parsePort(value: string | undefined): number {
  const port = Number(value ?? "3005");

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  return port;
}

function requireSecret(value: string | undefined): string {
  if (!value || value.length < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET must be set to a value containing at least 32 characters.",
    );
  }

  return value;
}

function parseOrigins(value: string | undefined): string[] {
  const origins = (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length === 0) {
    throw new Error("TRUSTED_ORIGINS must contain at least one frontend origin.");
  }

  return origins;
}

function requireDatabaseUrl(value: string | undefined): string {
  if (!value) {
    throw new Error("DATABASE_URL must contain a PostgreSQL connection string.");
  }

  const url = new URL(value);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres:// or postgresql:// protocol.");
  }

  return value;
}

export const config = {
  port: parsePort(process.env.PORT),
  baseUrl: process.env.BETTER_AUTH_URL ?? "http://localhost:3005",
  secret: requireSecret(process.env.BETTER_AUTH_SECRET),
  trustedOrigins: parseOrigins(process.env.TRUSTED_ORIGINS),
  databaseUrl: requireDatabaseUrl(process.env.DATABASE_URL),
};
