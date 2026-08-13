import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL must contain a PostgreSQL connection string.");
}

const globalDatabase = globalThis as typeof globalThis & {
  planActualPool?: Pool;
};

export const pool =
  globalDatabase.planActualPool ??
  new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalDatabase.planActualPool = pool;
}

export const db = drizzle({ client: pool });
