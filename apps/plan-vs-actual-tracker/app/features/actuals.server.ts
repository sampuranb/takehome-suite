import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../db.server";
import { actuals } from "../schema.server";
import { DomainError, getDatabaseError } from "./errors.server";
import { assertMonthOpen, assertMonthsOpen } from "./locks.server";
import type { ActualIntent } from "./actuals.schema";
import { monthToDatabaseDate } from "./shared.schema";

export type ActualRow = Awaited<ReturnType<typeof listActualsForMonth>>[number];

const selection = {
  id: actuals.id,
  categoryId: actuals.categoryId,
  month: actuals.month,
  amountCents: actuals.amountCents,
  note: actuals.note,
  createdAt: actuals.createdAt,
  updatedAt: actuals.updatedAt,
};

function translateActualError(error: unknown): never {
  const failure = getDatabaseError(error);
  if (failure.code === "23503" && failure.constraint === "actuals_owner_category_fk") {
    throw new DomainError("NOT_FOUND", "Category not found.");
  }
  throw error;
}

export async function listActualsForMonth(authUserId: string, month: string) {
  return db
    .select(selection)
    .from(actuals)
    .where(
      and(
        eq(actuals.authUserId, authUserId),
        eq(actuals.month, monthToDatabaseDate(month)),
      ),
    )
    .orderBy(asc(actuals.categoryId), asc(actuals.createdAt), asc(actuals.id));
}

export async function createActual(
  authUserId: string,
  input: Extract<ActualIntent, { intent: "create-actual" }>,
) {
  try {
    return await db.transaction(async (transaction) => {
      await assertMonthOpen(transaction, authUserId, input.month);
      const [entry] = await transaction
        .insert(actuals)
        .values({
          authUserId,
          categoryId: input.categoryId,
          month: monthToDatabaseDate(input.month),
          amountCents: input.amount,
          note: input.note,
        })
        .returning(selection);
      return entry;
    });
  } catch (error) {
    translateActualError(error);
  }
}

export async function updateActual(
  authUserId: string,
  input: Extract<ActualIntent, { intent: "update-actual" }>,
) {
  try {
    return await db.transaction(async (transaction) => {
      const [saved] = await transaction
        .select({ month: actuals.month })
        .from(actuals)
        .where(and(eq(actuals.authUserId, authUserId), eq(actuals.id, input.id)))
        .for("update");
      if (!saved) throw new DomainError("NOT_FOUND", "Actual entry not found.");
      await assertMonthsOpen(transaction, authUserId, [
        saved.month.slice(0, 7),
        input.month,
      ]);
      const [entry] = await transaction
        .update(actuals)
        .set({
          categoryId: input.categoryId,
          month: monthToDatabaseDate(input.month),
          amountCents: input.amount,
          note: input.note,
          updatedAt: sql`now()`,
        })
        .where(and(eq(actuals.authUserId, authUserId), eq(actuals.id, input.id)))
        .returning(selection);
      if (!entry) throw new DomainError("NOT_FOUND", "Actual entry not found.");
      return { entry, originalMonth: saved.month };
    });
  } catch (error) {
    translateActualError(error);
  }
}

export async function deleteActual(authUserId: string, id: string) {
  return db.transaction(async (transaction) => {
    const [saved] = await transaction
      .select({ month: actuals.month })
      .from(actuals)
      .where(and(eq(actuals.authUserId, authUserId), eq(actuals.id, id)))
      .for("update");
    if (!saved) throw new DomainError("NOT_FOUND", "Actual entry not found.");
    await assertMonthOpen(transaction, authUserId, saved.month.slice(0, 7));
    const [deleted] = await transaction
      .delete(actuals)
      .where(and(eq(actuals.authUserId, authUserId), eq(actuals.id, id)))
      .returning({ id: actuals.id });
    if (!deleted) throw new DomainError("NOT_FOUND", "Actual entry not found.");
    return { ...deleted, originalMonth: saved.month };
  });
}
