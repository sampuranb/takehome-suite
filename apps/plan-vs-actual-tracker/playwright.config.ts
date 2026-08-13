import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "plan-actual-flow.spec.ts",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.PLAN_ACTUAL_BASE_URL ?? "http://localhost:5175",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
