import { describe, expect, it } from "vitest";
import {
  MAX_SAFE_CENTS,
  assertSafeCents,
  currencyInputSchema,
  databaseDateToMonth,
  formatCents,
  monthSchema,
  monthToDatabaseDate,
  parseCurrencyToCents,
} from "./shared.schema";
import { DomainError, statusForError, toActionError } from "./errors.server";

describe("month boundaries", () => {
  it.each(["0001-01", "2026-01", "9999-12"])("accepts canonical %s", (month) => {
    expect(monthSchema.parse(month)).toBe(month);
    expect(databaseDateToMonth(monthToDatabaseDate(month))).toBe(month);
  });

  it.each(["0000-01", "2026-1", "2026-00", "2026-13", " 2026-01", "2026-01-01"])(
    "rejects noncanonical %s",
    (month) => expect(monthSchema.safeParse(month).success).toBe(false),
  );
});

describe("currency boundaries", () => {
  it.each([
    ["0", 0],
    ["12", 1200],
    ["12.3", 1230],
    ["12.30", 1230],
    [".50", 50],
    ["90071992547409.91", MAX_SAFE_CENTS],
  ])("parses %s exactly", (raw, expected) => {
    expect(parseCurrencyToCents(raw)).toBe(expected);
    expect(currencyInputSchema.parse(raw)).toBe(expected);
  });

  it.each(["", "-1", "+1", "$1", "1,000", "1e3", "1.", "1.001", "90071992547409.92"])(
    "rejects %s",
    (raw) => expect(currencyInputSchema.safeParse(raw).success).toBe(false),
  );

  it("formats exact cent boundaries", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(1)).toBe("$0.01");
    expect(formatCents(-20_000)).toBe("-$200.00");
    expect(formatCents(MAX_SAFE_CENTS)).toBe("$90,071,992,547,409.91");
    expect(assertSafeCents(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("safe errors", () => {
  it("preserves explicit domain errors", () => {
    const result = toActionError(new DomainError("MONTH_LOCKED", "January is locked."));
    expect(result.error).toEqual({ code: "MONTH_LOCKED", message: "January is locked." });
    expect(statusForError(result.error.code)).toBe(409);
  });

  it("sanitizes unknown failures", () => {
    expect(toActionError(new Error("secret SQL"))).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "The request could not be completed." },
    });
  });
});
