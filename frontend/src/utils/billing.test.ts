import { describe, expect, test } from 'vitest'
import type { Invoice } from '../types'
import { clientSnapshot, matchClientId, newLine, previewDocument, totalsByCurrency } from './billing'
import { InvoiceSchema } from './validation'

const profile = { type: 'self_employed', defaultVat: 0, defaultWithholding: 0 } as const
const base = { ...newLine(profile), description: 'Prueba' }

describe('Documentos de facturación', () => {
  test('respeta los porcentajes cero y las tasas específicas del perfil', () => {
    expect(newLine(profile)).toMatchObject({ vat: 0, withholding: 0 })
    expect(newLine({ ...profile, defaultVat: 7.5, defaultWithholding: 3 })).toMatchObject({ vat: 7.5, withholding: 3 })
    expect(newLine({ ...profile, type: 'company', defaultWithholding: 15 }).withholding).toBe(0)
  })

  test('redondea cada base y cada impuesto antes de sumar, igual que el servidor', () => {
    const line = { ...base, unitPrice: 0.03, vat: 21, withholding: 15 }
    const { lines, totals, grandTotal } = previewDocument([line, line], false, false)
    expect(lines[0].lineTotal).toBe(0.04)
    expect(totals).toEqual({ subtotal: 0.06, vatAmount: 0.02, withholdingAmount: 0 })
    expect(grandTotal).toBe(0.08)
    expect(previewDocument([line, { ...line, quantity: -1 }], false, false).grandTotal).toBe(0)
  })

  test('los servicios de sociedad usan cantidad uno y no retienen IRPF', () => {
    const line = { ...base, unitPrice: 100, quantity: 3, withholding: 15, vat: 21 }
    expect(previewDocument([line], true, true).grandTotal).toBe(121)
    expect(previewDocument([line], false, false).grandTotal).toBe(318)
    expect(line.quantity).toBe(3)
  })

  test('redondea medios céntimos en decimal y conserva los totales históricos', () => {
    const line = { ...base, unitPrice: 1.005, vat: 50, withholding: 50 }
    const positive = previewDocument([line], false, false)
    expect(positive.totals).toEqual({ subtotal: 1.01, vatAmount: 0.51, withholdingAmount: 0.51 })
    expect(previewDocument([{ ...line, quantity: -1 }], false, false).grandTotal).toBe(-1.01)
    expect(previewDocument([{ ...line, quantity: 1e-7, unitPrice: 10_050_000 }], false, false).grandTotal).toBe(1.01)
    const saved: Invoice = {
      status: 'paid', billingUnit: 'hours', issueDate: '2026-03-01', currency: 'EUR',
      lines: [line], client: clientSnapshot(), subtotal: 1, vatAmount: 0.5, withholdingAmount: 0.5, grandTotal: 1,
    }
    expect(previewDocument([line], false, true, saved).grandTotal).toBe(1)
  })

  test('no mezcla divisas al calcular los totales del listado', () => {
    const invoice: Invoice = {
      issueDate: '2026-03-02', currency: 'EUR', status: 'paid', billingUnit: 'hours',
      lines: [base], client: clientSnapshot(), grandTotal: 106, vatAmount: 21, withholdingAmount: 15,
    }
    expect(totalsByCurrency([invoice, { ...invoice, currency: 'USD' }, invoice])).toEqual([
      { currency: 'EUR', total: 212, vat: 42, withholding: 30 },
      { currency: 'USD', total: 106, vat: 21, withholding: 15 },
    ])
  })

  test('solo asocia clientes históricos por identificador fiscal inequívoco', () => {
    const a = { ...clientSnapshot(), taxId: 'ABC', id: 'a', name: 'Cliente' }
    expect(matchClientId([a], ' abc ')).toBe('a')
    expect(matchClientId([a, { ...a, id: 'b' }], 'ABC')).toBeUndefined()
    expect(matchClientId([a], 'DEF')).toBeUndefined()
    expect(matchClientId([a], '')).toBeUndefined()
  })

  test('vaciar una búsqueda de cliente invalida el formulario', () => {
    const client = { name: 'Cliente', taxId: 'NIF', address: 'Dirección', city: 'Ciudad', postalCode: '00000', country: 'País' }
    const doc = { issueDate: '2026-03-02', lines: [base], client: clientSnapshot(client) }
    expect(InvoiceSchema.safeParse(doc).success).toBe(true)
    expect(InvoiceSchema.safeParse({ ...doc, client: clientSnapshot() }).success).toBe(false)
    expect(InvoiceSchema.safeParse({ ...doc, lines: [{ ...base, description: ' ' }] }).success).toBe(false)
  })
})
