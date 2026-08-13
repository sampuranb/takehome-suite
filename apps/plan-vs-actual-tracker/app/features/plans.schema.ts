import { z } from "zod";
import { currencyInputSchema, monthSchema } from "./shared.schema";

export const planFormSchema = z.object({
  intent: z.literal("save-plan"),
  categoryId: z.uuid(),
  month: monthSchema,
  target: currencyInputSchema,
});

export type PlanFormInput = z.infer<typeof planFormSchema>;

export function centsToInput(cents: number): string {
  const value = BigInt(cents);
  const whole = value / 100n;
  const fraction = (value % 100n).toString().padStart(2, "0");
  return `${whole}.${fraction}`;
}
