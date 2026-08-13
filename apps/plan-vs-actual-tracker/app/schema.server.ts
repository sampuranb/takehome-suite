import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const auditColumns = {
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
    .defaultNow()
    .notNull(),
};

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authUserId: text("auth_user_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 120 }).notNull(),
    ...auditColumns,
  },
  (table) => [
    unique("categories_owner_normalized_name_unique").on(
      table.authUserId,
      table.normalizedName,
    ),
    unique("categories_owner_id_unique").on(table.authUserId, table.id),
    check("categories_name_not_blank_check", sql`btrim(${table.name}) <> ''`),
    check(
      "categories_normalized_name_not_blank_check",
      sql`btrim(${table.normalizedName}) <> ''`,
    ),
  ],
);

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authUserId: text("auth_user_id").notNull(),
    categoryId: uuid("category_id").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    targetCents: bigint("target_cents", { mode: "number" }).notNull(),
    ...auditColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.authUserId, table.categoryId],
      foreignColumns: [categories.authUserId, categories.id],
      name: "plans_owner_category_fk",
    }).onDelete("restrict"),
    unique("plans_owner_category_month_unique").on(
      table.authUserId,
      table.categoryId,
      table.month,
    ),
    check("plans_month_first_day_check", sql`extract(day from ${table.month}) = 1`),
    check(
      "plans_target_cents_range_check",
      sql`${table.targetCents} between 0 and 9007199254740991`,
    ),
    index("plans_owner_month_category_idx").on(
      table.authUserId,
      table.month,
      table.categoryId,
    ),
  ],
);

export const actuals = pgTable(
  "actuals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authUserId: text("auth_user_id").notNull(),
    categoryId: uuid("category_id").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    note: text("note"),
    ...auditColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.authUserId, table.categoryId],
      foreignColumns: [categories.authUserId, categories.id],
      name: "actuals_owner_category_fk",
    }).onDelete("restrict"),
    check("actuals_month_first_day_check", sql`extract(day from ${table.month}) = 1`),
    check(
      "actuals_amount_cents_range_check",
      sql`${table.amountCents} between 0 and 9007199254740991`,
    ),
    check(
      "actuals_note_length_check",
      sql`${table.note} is null or char_length(${table.note}) <= 1000`,
    ),
    index("actuals_owner_month_category_idx").on(
      table.authUserId,
      table.month,
      table.categoryId,
    ),
    index("actuals_owner_category_idx").on(table.authUserId, table.categoryId),
  ],
);

export const monthLocks = pgTable(
  "month_locks",
  {
    authUserId: text("auth_user_id").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.authUserId, table.month],
      name: "month_locks_owner_month_pk",
    }),
    check("month_locks_month_first_day_check", sql`extract(day from ${table.month}) = 1`),
  ],
);

export type Category = typeof categories.$inferSelect;
export type Plan = typeof plans.$inferSelect;
export type Actual = typeof actuals.$inferSelect;
export type MonthLock = typeof monthLocks.$inferSelect;
