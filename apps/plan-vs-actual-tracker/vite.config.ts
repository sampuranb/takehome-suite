import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [reactRouter()],
  test: {
    exclude: ["tests/plan-actual-flow.spec.ts", "**/node_modules/**", "**/.git/**"],
  },
});
