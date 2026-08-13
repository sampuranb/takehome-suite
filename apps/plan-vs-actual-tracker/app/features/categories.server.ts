import { and, asc, eq } from "drizzle-orm";
import { db } from "../db.server";
import { categories } from "../schema.server";
import { DomainError, getDatabaseError } from "./errors.server";
import type { CategoryIntent } from "./categories.schema";

function categoryDatabaseError(error: unknown): never {
  const failure = getDatabaseError(error);
  if (
    failure.code === "23505" &&
    failure.constraint === "categories_owner_normalized_name_unique"
  ) {
    throw new DomainError("CONFLICT", "A category with that name already exists.", {
      name: ["Choose a different category name."],
    });
  }
  if (
    failure.code === "23503" &&
    ["plans_owner_category_fk", "actuals_owner_category_fk"].includes(
      failure.constraint ?? "",
    )
  ) {
    throw new DomainError(
      "CATEGORY_IN_USE",
      "This category has planning data and cannot be deleted.",
    );
  }
  throw error;
}

export async function listCategories(authUserId: string) {
  return db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.authUserId, authUserId))
    .orderBy(asc(categories.normalizedName), asc(categories.id));
}

export async function createCategory(
  authUserId: string,
  input: Extract<CategoryIntent, { intent: "create" }>["name"],
) {
  try {
    const [category] = await db
      .insert(categories)
      .values({ authUserId, name: input.name, normalizedName: input.normalizedName })
      .returning({ id: categories.id, name: categories.name });
    return category;
  } catch (error) {
    categoryDatabaseError(error);
  }
}

export async function renameCategory(
  authUserId: string,
  id: string,
  input: Extract<CategoryIntent, { intent: "rename" }>["name"],
) {
  try {
    const [category] = await db
      .update(categories)
      .set({
        name: input.name,
        normalizedName: input.normalizedName,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(categories.authUserId, authUserId), eq(categories.id, id)))
      .returning({ id: categories.id, name: categories.name });
    if (!category) throw new DomainError("NOT_FOUND", "Category not found.");
    return category;
  } catch (error) {
    categoryDatabaseError(error);
  }
}

export async function deleteUnusedCategory(authUserId: string, id: string) {
  try {
    const [category] = await db
      .delete(categories)
      .where(and(eq(categories.authUserId, authUserId), eq(categories.id, id)))
      .returning({ id: categories.id });
    if (!category) throw new DomainError("NOT_FOUND", "Category not found.");
    return category;
  } catch (error) {
    categoryDatabaseError(error);
  }
}
