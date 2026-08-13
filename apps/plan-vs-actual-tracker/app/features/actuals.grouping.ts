import type { Actual } from "../schema.server";
import { DomainError } from "./errors.server";
import { MAX_SAFE_CENTS } from "./shared.schema";

export type ActualGroupRow = Pick<
  Actual,
  "id" | "categoryId" | "month" | "amountCents" | "note" | "createdAt" | "updatedAt"
>;

export function groupActualsByCategory(entries: ActualGroupRow[]) {
  const grouped: Record<string, { entries: ActualGroupRow[]; totalCents: number }> = {};
  for (const entry of entries) {
    const group = (grouped[entry.categoryId] ??= { entries: [], totalCents: 0 });
    const total = BigInt(group.totalCents) + BigInt(entry.amountCents);
    if (total > BigInt(MAX_SAFE_CENTS)) {
      throw new DomainError("VALIDATION", "Actual total exceeds the supported range.");
    }
    group.entries.push(entry);
    group.totalCents = Number(total);
  }
  return grouped;
}
