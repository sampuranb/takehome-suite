import { z } from "zod";

export const MAX_SAFE_CENTS = Number.MAX_SAFE_INTEGER;
const MAX_SAFE_CENTS_BIGINT = BigInt(MAX_SAFE_CENTS);
const monthPattern = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/;
const databaseMonthPattern = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-01$/;
const currencyPattern = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

export const monthSchema = z.string().regex(monthPattern, "Use the YYYY-MM format.");
export const centsSchema = z.int().nonnegative().max(MAX_SAFE_CENTS);
export const safeCentsSchema = z
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(MAX_SAFE_CENTS);

export function normalizeMonth(value: string): string {
  return monthSchema.parse(value);
}

export function monthToDatabaseDate(value: string): string {
  return `${normalizeMonth(value)}-01`;
}

export function databaseDateToMonth(value: string): string {
  if (!databaseMonthPattern.test(value)) {
    throw new Error("Database month must be the first day of a canonical month.");
  }
  return value.slice(0, 7);
}

export function parseCurrencyToCents(raw: string): number {
  const value = raw.trim();
  if (value.length === 0 || value.length > 18 || !currencyPattern.test(value)) {
    throw new Error("Enter a non-negative amount with no more than two decimals.");
  }

  const [whole = "0", fraction = ""] = value.split(".");
  const cents = BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0") || "0");
  if (cents > MAX_SAFE_CENTS_BIGINT) {
    throw new Error("Amount is too large.");
  }
  return Number(cents);
}

export const currencyInputSchema = z.string().transform((value, context) => {
  try {
    return parseCurrencyToCents(value);
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Enter a valid amount.",
    });
    return z.NEVER;
  }
});

export function assertSafeCents(value: number): number {
  return safeCentsSchema.parse(value);
}

export function formatCents(value: number, currency = "USD"): string {
  assertSafeCents(value);
  const cents = BigInt(value);
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const whole = magnitude / 100n;
  const fraction = (magnitude % 100n).toString().padStart(2, "0");
  const currencyParts = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).formatToParts(whole);
  const groupedWhole = currencyParts
    .filter((part) => part.type === "integer" || part.type === "group")
    .map((part) => part.value)
    .join("");
  const symbol = currencyParts.find((part) => part.type === "currency")?.value ?? "$";
  return `${negative ? "-" : ""}${symbol}${groupedWhole}.${fraction}`;
}
