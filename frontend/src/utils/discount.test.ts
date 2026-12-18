// @vitest-environment node
import { expect, test } from 'vitest'
import { InvoiceLineSchema } from './validation'
import { calculateLineTotal } from './index'

test('Una línea de descuento resta la base y el IVA', () => {
  const discount = { description: 'Descuento', quantity: -1, unitPrice: 260, vat: 21, withholding: 0 }
  expect(InvoiceLineSchema.safeParse(discount).success).toBe(true)
  expect(calculateLineTotal(-1, 260, 21, 0)).toBe(-314.6)
  expect(InvoiceLineSchema.safeParse({ ...discount, quantity: 0 }).success).toBe(false)
  expect(InvoiceLineSchema.safeParse({ ...discount, unitPrice: -1 }).success).toBe(false)
})
