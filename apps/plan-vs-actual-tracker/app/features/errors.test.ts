import { describe, expect, it } from "vitest";
import { getDatabaseError, toDomainError } from "./errors.server";

describe("database error translation", () => {
  it("unwraps Drizzle-style error causes without weakening the error type", () => {
    const wrapped = new Error("query failed", {
      cause: { code: "23503", constraint: "plans_owner_category_fk" },
    });

    expect(getDatabaseError(wrapped)).toEqual({
      code: "23503",
      constraint: "plans_owner_category_fk",
    });
    expect(toDomainError(wrapped).code).toBe("CATEGORY_IN_USE");
  });

  it("stops safely for unrelated and cyclic errors", () => {
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;

    expect(getDatabaseError(new Error("unrelated"))).toEqual({});
    expect(getDatabaseError(cyclic)).toEqual({});
  });
});
