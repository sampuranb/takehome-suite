import { z } from "zod";
import { currencyInputSchema, monthSchema } from "./shared.schema";

const noteSchema = z
  .string()
  .max(1000, "Note must contain 1,000 characters or fewer.")
  .transform((value) => value.trim() || null);

export const actualIntentSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("create-actual"),
    categoryId: z.uuid(),
    month: monthSchema,
    amount: currencyInputSchema,
    note: noteSchema,
  }),
  z.object({
    intent: z.literal("update-actual"),
    id: z.uuid(),
    categoryId: z.uuid(),
    month: monthSchema,
    amount: currencyInputSchema,
    note: noteSchema,
  }),
  z.object({ intent: z.literal("delete-actual"), id: z.uuid() }),
]);

export type ActualIntent = z.infer<typeof actualIntentSchema>;
