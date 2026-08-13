import { z } from "zod";

export function normalizeCategoryName(value: string): {
  name: string;
  normalizedName: string;
} {
  const name = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const normalizedName = name.toLowerCase().normalize("NFKC");
  if (!name) throw new Error("Category name is required.");
  if (name.length > 120 || normalizedName.length > 120) {
    throw new Error("Category name must contain 120 characters or fewer.");
  }
  return { name, normalizedName };
}

const categoryNameSchema = z.string().transform((value, context) => {
  try {
    return normalizeCategoryName(value);
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Enter a valid category name.",
    });
    return z.NEVER;
  }
});

export const categoryIntentSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("create"), name: categoryNameSchema }),
  z.object({ intent: z.literal("rename"), id: z.uuid(), name: categoryNameSchema }),
  z.object({ intent: z.literal("delete"), id: z.uuid() }),
]);

export type CategoryIntent = z.infer<typeof categoryIntentSchema>;
