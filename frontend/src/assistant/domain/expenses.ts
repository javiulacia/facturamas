import { z } from 'zod'

// Extract only reviewable fields. Neither raw OCR text, paths nor model-supplied
// identities can become part of the record sent to the finance API.
const amount = z.number().min(-1e11).max(1e11).nullable().transform(value => value ?? undefined)
export const expenseSchema = z.object({
  vendor: z.string().trim().max(250),
  taxId: z.string().trim().max(64),
  expenseDate: z.union([z.iso.date(), z.literal('')]),
  invoiceNumber: z.string().trim().max(120),
  category: z.string().trim().max(120),
  currency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/),
  amount,
  baseAmount: amount,
  vatAmount: amount,
})
export type ExpenseSuggestion = z.infer<typeof expenseSchema>
