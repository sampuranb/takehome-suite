import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "../db.server";
import { actuals, categories, plans } from "../schema.server";
import { databaseDateToMonth, monthToDatabaseDate } from "./shared.schema";
import { buildReport, type ReportRange } from "./reports.schema";

export async function queryReportInputs(authUserId: string, range: ReportRange) {
  const start = monthToDatabaseDate(range.start);
  const end = monthToDatabaseDate(range.end);
  return db.transaction(
    async (transaction) => {
      const categoryRows = await transaction
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.authUserId, authUserId))
        .orderBy(asc(categories.normalizedName), asc(categories.id));
      const planRows = await transaction
        .select({ categoryId: plans.categoryId, month: plans.month, targetCents: plans.targetCents })
        .from(plans)
        .where(
          and(
            eq(plans.authUserId, authUserId),
            gte(plans.month, start),
            lte(plans.month, end),
          ),
        );
      const actualRows = await transaction
        .select({
          categoryId: actuals.categoryId,
          month: actuals.month,
          amountCents: sql<string>`sum(${actuals.amountCents})`,
        })
        .from(actuals)
        .where(
          and(
            eq(actuals.authUserId, authUserId),
            gte(actuals.month, start),
            lte(actuals.month, end),
          ),
        )
        .groupBy(actuals.categoryId, actuals.month);
      return {
        categories: categoryRows,
        plans: planRows.map((row) => ({ ...row, month: databaseDateToMonth(row.month) })),
        actuals: actualRows.map((row) => ({ ...row, month: databaseDateToMonth(row.month) })),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function getReport(authUserId: string, range: ReportRange) {
  return buildReport(range, await queryReportInputs(authUserId, range));
}
