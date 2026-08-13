import { z } from "zod";
import { MAX_SAFE_CENTS, monthSchema } from "./shared.schema";

export const MAX_REPORT_MONTHS = 60;
const reportRangeSchema = z.object({ start: monthSchema, end: monthSchema });

export type ReportRange = z.infer<typeof reportRangeSchema>;
export type ReportInput = {
  categories: { id: string; name: string }[];
  plans: { categoryId: string; month: string; targetCents: number }[];
  actuals: { categoryId: string; month: string; amountCents: string | number }[];
};

function monthIndex(month: string): number {
  const [year, number] = month.split("-").map(Number);
  return (year - 1) * 12 + number - 1;
}

function fromMonthIndex(index: number): string {
  const year = Math.floor(index / 12) + 1;
  const month = (index % 12) + 1;
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}`;
}

export function listMonthsInclusive(start: string, end: string): string[] {
  monthSchema.parse(start);
  monthSchema.parse(end);
  const first = monthIndex(start);
  const last = monthIndex(end);
  if (last < first) throw new Error("End month must not be before start month.");
  const length = last - first + 1;
  if (length > MAX_REPORT_MONTHS) {
    throw new Error(`Select a range of ${MAX_REPORT_MONTHS} months or fewer.`);
  }
  return Array.from({ length }, (_, offset) => fromMonthIndex(first + offset));
}

export function validateReportRange(
  start: string | null,
  end: string | null,
  defaultMonth: string,
): ReportRange {
  if (!start && !end) return { start: monthSchema.parse(defaultMonth), end: defaultMonth };
  if (!start || !end) throw new Error("Choose both a start and end month.");
  const range = reportRangeSchema.parse({ start, end });
  listMonthsInclusive(range.start, range.end);
  return range;
}

function checkedNumber(value: bigint): number {
  if (value > BigInt(MAX_SAFE_CENTS) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error("Report total exceeds the supported range.");
  }
  return Number(value);
}

export function calculateVariance(planCents: number, actualCents: number): number {
  return checkedNumber(BigInt(actualCents) - BigInt(planCents));
}

export function calculateVarianceBasisPoints(
  planCents: number,
  actualCents: number,
): number | null {
  if (planCents === 0) return null;
  const numerator = (BigInt(actualCents) - BigInt(planCents)) * 10_000n;
  const denominator = BigInt(planCents);
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  let rounded = magnitude / denominator;
  if ((magnitude % denominator) * 2n >= denominator) rounded += 1n;
  return checkedNumber(negative ? -rounded : rounded);
}

export function formatBasisPoints(value: number | null): string {
  if (value === null) return "N/A";
  const negative = value < 0;
  const magnitude = Math.abs(value);
  return `${negative ? "−" : value > 0 ? "+" : ""}${Math.floor(magnitude / 100)}.${(
    magnitude % 100
  )
    .toString()
    .padStart(2, "0")}%`;
}

export function buildReport(range: ReportRange, input: ReportInput) {
  const months = listMonthsInclusive(range.start, range.end);
  const planMap = new Map<string, number>(
    input.plans.map((plan) => [`${plan.categoryId}|${plan.month}`, plan.targetCents]),
  );
  const actualMap = new Map<string, number>(
    input.actuals.map((actual) => {
      const amount = BigInt(actual.amountCents);
      return [`${actual.categoryId}|${actual.month}`, checkedNumber(amount)] as const;
    }),
  );

  const rows = months.flatMap((month) =>
    input.categories.map((category) => {
      const key = `${category.id}|${month}`;
      const planCents = planMap.get(key) ?? 0;
      const actualCents = actualMap.get(key) ?? 0;
      return {
        id: key,
        categoryId: category.id,
        categoryName: category.name,
        month,
        planCents,
        actualCents,
        varianceCents: calculateVariance(planCents, actualCents),
        varianceBasisPoints: calculateVarianceBasisPoints(planCents, actualCents),
      };
    }),
  );

  const totalPlan = rows.reduce((sum, row) => sum + BigInt(row.planCents), 0n);
  const totalActual = rows.reduce((sum, row) => sum + BigInt(row.actualCents), 0n);
  const planCents = checkedNumber(totalPlan);
  const actualCents = checkedNumber(totalActual);
  const totals = {
    planCents,
    actualCents,
    varianceCents: calculateVariance(planCents, actualCents),
    varianceBasisPoints: calculateVarianceBasisPoints(planCents, actualCents),
  };
  const monthlySeries = months.map((month) => {
    const monthRows = rows.filter((row) => row.month === month);
    return {
      month,
      varianceCents: checkedNumber(
        monthRows.reduce((sum, row) => sum + BigInt(row.varianceCents), 0n),
      ),
    };
  });
  return { range, rows, totals, monthlySeries };
}
