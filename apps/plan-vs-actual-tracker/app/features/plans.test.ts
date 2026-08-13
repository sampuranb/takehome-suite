import { describe, expect, it } from "vitest";
import { centsToInput, planFormSchema } from "./plans.schema";

const categoryId = "8b55aa7d-42e0-4b9b-b2e4-0fdb72076706";

describe("plan form", () => {
  it.each([
    ["0", 0],
    ["0.00", 0],
    [".00", 0],
    ["5000", 500_000],
    ["90071992547409.91", Number.MAX_SAFE_INTEGER],
  ])("parses target %s", (target, expected) => {
    const result = planFormSchema.parse({
      intent: "save-plan",
      categoryId,
      month: "2026-01",
      target,
    });
    expect(result.target).toBe(expected);
  });

  it.each(["-1", "1e3", "", "1.001", "90071992547409.92"])("rejects target %s", (target) => {
    expect(
      planFormSchema.safeParse({ intent: "save-plan", categoryId, month: "2026-01", target })
        .success,
    ).toBe(false);
  });

  it.each(["2026-1", "2026-13", "0000-01"])("rejects month %s", (month) => {
    expect(
      planFormSchema.safeParse({ intent: "save-plan", categoryId, month, target: "0" }).success,
    ).toBe(false);
  });

  it("formats cents for an exact input round-trip", () => {
    expect(centsToInput(0)).toBe("0.00");
    expect(centsToInput(500_001)).toBe("5000.01");
  });
});
