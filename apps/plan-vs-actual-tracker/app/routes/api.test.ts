import { describe, expect, it } from "vitest";
import { actualIntentSchema } from "../features/actuals.schema";
import { categoryIntentSchema } from "../features/categories.schema";
import { planFormSchema } from "../features/plans.schema";

describe("API contract adapters", () => {
  it("accepts documented category payloads", () => {
    expect(categoryIntentSchema.safeParse({ intent: "create", name: "Marketing" }).success).toBe(true);
  });
  it("keeps monetary inputs as exact strings", () => {
    expect(planFormSchema.parse({ intent: "save-plan", categoryId: "8b55aa7d-42e0-4b9b-b2e4-0fdb72076706", month: "2026-01", target: "5000.00" }).target).toBe(500_000);
    const actual = actualIntentSchema.parse({ intent: "create-actual", categoryId: "8b55aa7d-42e0-4b9b-b2e4-0fdb72076706", month: "2026-01", amount: "4800.00", note: "" });
    expect(actual.intent === "create-actual" ? actual.amount : null).toBe(480_000);
  });
});
