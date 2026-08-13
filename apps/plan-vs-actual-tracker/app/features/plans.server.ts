import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../db.server";
import { plans } from "../schema.server";
import { DomainError, getDatabaseError } from "./errors.server";
import { assertMonthOpen } from "./locks.server";
import type { PlanFormInput } from "./plans.schema";
import { monthToDatabaseDate } from "./shared.schema";

export async function listPlansForMonth(authUserId: string, month: string) {
  return db
    .select({ categoryId: plans.categoryId, targetCents: plans.targetCents })
    .from(plans)
    .where(
      and(
        eq(plans.authUserId, authUserId),
        eq(plans.month, monthToDatabaseDate(month)),
      ),
    )
    .orderBy(asc(plans.categoryId));
}

export async function upsertPlan(authUserId: string, input: PlanFormInput) {
  try {
    return await db.transaction(async (transaction) => {
      await assertMonthOpen(transaction, authUserId, input.month);
      const [plan] = await transaction
        .insert(plans)
        .values({
          authUserId,
          categoryId: input.categoryId,
          month: monthToDatabaseDate(input.month),
          targetCents: input.target,
        })
        .onConflictDoUpdate({
          target: [plans.authUserId, plans.categoryId, plans.month],
          set: { targetCents: input.target, updatedAt: sql`now()` },
        })
        .returning({
          id: plans.id,
          categoryId: plans.categoryId,
          month: plans.month,
          targetCents: plans.targetCents,
        });
      return plan;
    });
  } catch (error) {
    const failure = getDatabaseError(error);
    if (failure.code === "23503" && failure.constraint === "plans_owner_category_fk") {
      throw new DomainError("NOT_FOUND", "Category not found.");
    }
    throw error;
  }
}
