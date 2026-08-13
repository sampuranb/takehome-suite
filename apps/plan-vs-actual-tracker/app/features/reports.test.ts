import { describe, expect, it } from "vitest";
import {
  buildReport,
  calculateVarianceBasisPoints,
  formatBasisPoints,
  listMonthsInclusive,
  validateReportRange,
} from "./reports.schema";

describe("report range", () => {
  it("generates inclusive months across a year", () => {
    expect(listMonthsInclusive("2025-11", "2026-02")).toEqual([
      "2025-11", "2025-12", "2026-01", "2026-02",
    ]);
  });
  it("defaults and validates complete ranges", () => {
    expect(validateReportRange(null, null, "2026-01")).toEqual({ start: "2026-01", end: "2026-01" });
    expect(() => validateReportRange("2026-01", null, "2026-01")).toThrow("both");
    expect(() => listMonthsInclusive("2026-02", "2026-01")).toThrow("before");
    expect(() => listMonthsInclusive("2020-01", "2025-01")).toThrow("60");
  });
});

describe("exact variance percentage", () => {
  it("handles positive, negative, and zero plans", () => {
    expect(formatBasisPoints(calculateVarianceBasisPoints(500_000, 480_000))).toBe("−4.00%");
    expect(formatBasisPoints(calculateVarianceBasisPoints(2_000_000, 2_050_000))).toBe("+2.50%");
    expect(calculateVarianceBasisPoints(0, 100)).toBeNull();
  });
});

describe("authoritative report builder", () => {
  it("matches the supplied sample", () => {
    const report = buildReport(
      { start: "2026-01", end: "2026-02" },
      {
        categories: [{ id: "m", name: "Marketing" }, { id: "p", name: "Payroll" }],
        plans: [
          { categoryId: "m", month: "2026-01", targetCents: 500_000 },
          { categoryId: "p", month: "2026-01", targetCents: 2_000_000 },
          { categoryId: "m", month: "2026-02", targetCents: 500_000 },
          { categoryId: "p", month: "2026-02", targetCents: 2_000_000 },
        ],
        actuals: [
          { categoryId: "m", month: "2026-01", amountCents: "480000" },
          { categoryId: "p", month: "2026-01", amountCents: "2050000" },
          { categoryId: "p", month: "2026-02", amountCents: "1980000" },
        ],
      },
    );
    expect(report.rows.map((row) => [row.varianceCents, row.varianceBasisPoints])).toEqual([
      [-20_000, -400], [50_000, 250], [-500_000, -10_000], [-20_000, -100],
    ]);
    expect(report.totals).toEqual({
      planCents: 5_000_000,
      actualCents: 4_510_000,
      varianceCents: -490_000,
      varianceBasisPoints: -980,
    });
    expect(report.monthlySeries).toEqual([
      { month: "2026-01", varianceCents: 30_000 },
      { month: "2026-02", varianceCents: -520_000 },
    ]);
  });
});
