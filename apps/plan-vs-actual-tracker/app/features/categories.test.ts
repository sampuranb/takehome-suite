import { describe, expect, it } from "vitest";
import { categoryIntentSchema, normalizeCategoryName } from "./categories.schema";

describe("category normalization", () => {
  it("canonicalizes compatibility characters and whitespace", () => {
    expect(normalizeCategoryName("  Ｍarketing   Costs \n")).toEqual({
      name: "Marketing Costs",
      normalizedName: "marketing costs",
    });
  });

  it("makes capitalization share one key", () => {
    expect(normalizeCategoryName("PAYROLL").normalizedName).toBe(
      normalizeCategoryName("payroll").normalizedName,
    );
  });

  it("rejects blank and overlong names", () => {
    expect(() => normalizeCategoryName(" \t ")).toThrow("required");
    expect(() => normalizeCategoryName("a".repeat(121))).toThrow("120");
  });
});

describe("category intents", () => {
  const id = "8b55aa7d-42e0-4b9b-b2e4-0fdb72076706";

  it("validates create, rename, and delete", () => {
    const create = categoryIntentSchema.parse({ intent: "create", name: "Tools" });
    expect(create.intent === "create" ? create.name.name : null).toBe("Tools");
    expect(categoryIntentSchema.safeParse({ intent: "rename", id, name: "Software" }).success).toBe(true);
    expect(categoryIntentSchema.safeParse({ intent: "delete", id }).success).toBe(true);
  });

  it("rejects unknown intents and malformed ids", () => {
    expect(categoryIntentSchema.safeParse({ intent: "archive", id }).success).toBe(false);
    expect(categoryIntentSchema.safeParse({ intent: "delete", id: "other-user" }).success).toBe(false);
  });
});
