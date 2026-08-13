import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "../db.server";
import { monthLocks } from "../schema.server";
import { DomainError } from "./errors.server";
import { monthGuardKey } from "./locks.key";
import {
  databaseDateToMonth,
  monthToDatabaseDate,
} from "./shared.schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function acquireMonthGuards(
  transaction: Transaction,
  authUserId: string,
  months: string[],
) {
  const databaseMonths = [...new Set(months.map(monthToDatabaseDate))].sort();
  for (const month of databaseMonths) {
    const key = monthGuardKey(authUserId, month).toString();
    await transaction.execute(sql`select pg_advisory_xact_lock(${key}::bigint)`);
  }
  return databaseMonths;
}

export async function assertMonthsOpen(
  transaction: Transaction,
  authUserId: string,
  months: string[],
) {
  const databaseMonths = await acquireMonthGuards(transaction, authUserId, months);
  const [locked] = await transaction
    .select({ month: monthLocks.month })
    .from(monthLocks)
    .where(
      and(
        eq(monthLocks.authUserId, authUserId),
        inArray(monthLocks.month, databaseMonths),
      ),
    )
    .orderBy(asc(monthLocks.month))
    .limit(1);
  if (locked) {
    throw new DomainError(
      "MONTH_LOCKED",
      `${databaseDateToMonth(locked.month)} is locked and cannot be changed.`,
    );
  }
}

export function assertMonthOpen(
  transaction: Transaction,
  authUserId: string,
  month: string,
) {
  return assertMonthsOpen(transaction, authUserId, [month]);
}

export async function isMonthLocked(authUserId: string, month: string) {
  const [lock] = await db
    .select({ lockedAt: monthLocks.lockedAt })
    .from(monthLocks)
    .where(
      and(
        eq(monthLocks.authUserId, authUserId),
        eq(monthLocks.month, monthToDatabaseDate(month)),
      ),
    )
    .limit(1);
  return lock ?? null;
}

export async function listMonthLocks(authUserId: string, fromMonth: string, throughMonth: string) {
  const rows = await db
    .select({ month: monthLocks.month, lockedAt: monthLocks.lockedAt })
    .from(monthLocks)
    .where(
      and(
        eq(monthLocks.authUserId, authUserId),
        gte(monthLocks.month, monthToDatabaseDate(fromMonth)),
        lte(monthLocks.month, monthToDatabaseDate(throughMonth)),
      ),
    )
    .orderBy(asc(monthLocks.month));
  return rows.map((row) => ({ ...row, month: databaseDateToMonth(row.month) }));
}

export async function lockMonth(authUserId: string, month: string) {
  return db.transaction(async (transaction) => {
    await acquireMonthGuards(transaction, authUserId, [month]);
    const databaseMonth = monthToDatabaseDate(month);
    const [created] = await transaction
      .insert(monthLocks)
      .values({ authUserId, month: databaseMonth })
      .onConflictDoNothing()
      .returning({ month: monthLocks.month, lockedAt: monthLocks.lockedAt });
    if (created) return { ...created, created: true };
    const [existing] = await transaction
      .select({ month: monthLocks.month, lockedAt: monthLocks.lockedAt })
      .from(monthLocks)
      .where(
        and(
          eq(monthLocks.authUserId, authUserId),
          eq(monthLocks.month, databaseMonth),
        ),
      );
    if (!existing) throw new DomainError("INTERNAL", "The month could not be locked.");
    return { ...existing, created: false };
  });
}
