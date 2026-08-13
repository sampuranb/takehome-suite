import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./app/schema.server.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://localhost/plan_actual",
  },
  strict: true,
  verbose: true,
});
