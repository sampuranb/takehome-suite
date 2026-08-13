import { describe, expect, it } from "vitest";
import { actualIntentSchema } from "./actuals.schema";
import { groupActualsByCategory, type ActualGroupRow } from "./actuals.grouping";

const categoryId = "8b55aa7d-42e0-4b9b-b2e4-0fdb72076706";
const id = "e96dc923-daf6-492d-b102-67c27342822a";

describe("actual intents", () => {
  it("accepts zero and turns an empty note into null", () => {
    expect(
      actualIntentSchema.parse({
        intent: "create-actual",
        categoryId,
        month: "2026-01",
        amount: "0",
        note: "  ",
      }),
    ).toMatchObject({ amount: 0, note: null });
  });

  it.each(["-1", "1e3", "1.001", "90071992547409.92"])("rejects amount %s", (amount) => {
    expect(
      actualIntentSchema.safeParse({
        intent: "update-actual",
        id,
        categoryId,
        month: "2026-01",
        amount,
        note: "",
      }).success,
    ).toBe(false);
  });

  it("bounds notes and validates delete ids", () => {
    expect(actualIntentSchema.safeParse({ intent: "delete-actual", id }).success).toBe(true);
    expect(
      actualIntentSchema.safeParse({
        intent: "create-actual",
        categoryId,
        month: "2026-01",
        amount: "1",
        note: "x".repeat(1001),
      }).success,
    ).toBe(false);
  });
});

describe("actual grouping", () => {
  const entry = (entryId: string, category: string, amountCents: number): ActualGroupRow => ({
    id: entryId,
    categoryId: category,
    month: "2026-01-01",
    amountCents,
    note: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });

  it("retains entries and totals by category", () => {
    const grouped = groupActualsByCategory([
      entry(id, categoryId, 100),
      entry("f1c2a54e-f76e-437c-b5a4-dc876db1f673", categoryId, 250),
    ]);
    expect(grouped[categoryId].entries).toHaveLength(2);
    expect(grouped[categoryId].totalCents).toBe(350);
  });

  it("rejects an unsafe aggregate", () => {
    expect(() =>
      groupActualsByCategory([
        entry(id, categoryId, Number.MAX_SAFE_INTEGER),
        entry("f1c2a54e-f76e-437c-b5a4-dc876db1f673", categoryId, 1),
      ]),
    ).toThrow("supported range");
  });
});
