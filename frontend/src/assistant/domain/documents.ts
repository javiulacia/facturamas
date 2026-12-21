import type { InvoiceLine, BillingUnit, InvoiceScheduleFrequency } from '../../types'
import { z } from 'zod'

export interface ScheduleRule {
  frequency: InvoiceScheduleFrequency
  interval: number
  startDate: string
  servicePrice: number | null
}

export const draftSchema = z.object({
  cliente: z.string().trim().max(250),
  concepto: z.string().trim().max(2000),
  horas: z.number().positive().max(1e6).nullable(),
  precioHora: z.number().nonnegative().max(1e9).nullable(),
  precioFijo: z.boolean().optional(),
  vencimientoDias: z.number().int().min(0).max(3650).nullable(),
}).refine(data => !data.precioFijo || (data.horas == null && data.precioHora != null))
export type DraftLine = Pick<z.infer<typeof draftSchema>, 'concepto' | 'horas' | 'precioHora' | 'precioFijo'>
export type AssistantDraft = z.infer<typeof draftSchema> & {
  prompt: string
  lines?: DraftLine[]
  schedule?: ScheduleRule
  // Set only from an explicitly selected local record, never by the model.
  sourceTaxId?: string
  repeat?: { number: string; lines: InvoiceLine[]; billingUnit: BillingUnit; currency: string }
}
export type DraftKind = 'invoices' | 'budgets' | 'invoice-schedules'
export type AssistantMode = DraftKind | 'query' | 'chat'
export type Proposal = { type: 'proposal'; kind: DraftKind; draft: AssistantDraft }

export function mentionedCurrencies(prompt: string) {
  const text = prompt.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const units = text.match(/[€$£]|(?<![a-z])(?:eur|euros?|usd|dolares?|gbp|libras?|chf|jpy|cad|mxn|ars|cny|brl|aud|cop)\b/g) ?? []
  return [...new Set(units.map(unit => unit === '€' || unit.startsWith('eur') ? 'EUR'
    : unit === '$' || unit.startsWith('dolar') ? 'USD'
      : unit === '£' || unit.startsWith('libra') ? 'GBP' : unit.toUpperCase()))]
}

// Drafts cannot convert currencies. A missing currency in the model output
// must never re-label an explicit price.
export function checkCurrency(prompt: string, currency: string) {
  if (mentionedCurrencies(prompt).some(code => currency.toUpperCase() !== code)) {
    throw Error('Indica el precio en la moneda del perfil (' + currency + ').')
  }
}

export const amendment = z.object({
  field: z.enum(['horas', 'precioHora', 'concepto', 'cliente', 'vencimientoDias', 'unknown']),
  value: z.string().trim().max(250),
  change: z.enum(['replace', 'add']),
})

const normalize = (text: string) => text.normalize('NFC').trim().toLocaleLowerCase('es')

// A model suggestion must quote the user's value, without selecting part of
// another number, splitting a range, or silently dropping a second amount.
export function verifiedAmendment(text: string, patch: z.infer<typeof amendment>, previous: Proposal) {
  const { field, value, change } = patch
  if (field === 'unknown' || !value || (change === 'add' && field !== 'horas')) return
  const quote = normalize(value)
  const original = normalize(text)
  const pos = original.indexOf(quote)
  if (pos < 0 || /[\p{L}\d.,+\-]$/u.test(original.slice(0, pos)) ||
    /^[\p{L}\d]|^[.,]\d/u.test(original.slice(pos + quote.length))) return
  const rest = original.slice(0, pos) + ' ' + original.slice(pos + quote.length)
  if (/\d|%|\b(iva|irpf|descuento|menos|resta|quita|entre|o|no)\b/u.test(rest)) return
  if (field === 'concepto' || field === 'cliente') {
    if (!/\p{L}/u.test(value) || /[€$£%]/u.test(value)) return
    return (field === 'cliente' ? 'cliente ' : 'concepto ') + text.normalize('NFC').slice(pos, pos + quote.length)
  }
  if (field === 'horas' && /^(?:\d+(?:[.,]\d{1,2})?|[a-z]+)$/.test(quote)) {
    if (/€|\b(euros?|días?|tarifa|precio)\b/.test(rest)) return
    return (change === 'add' ? 'súmale ' : '') + quote + ' horas'
  }
  if (field === 'vencimientoDias' && /^\d+$/.test(quote) && /\b(días?|dias?|validez|plazo)\b/.test(rest)) return quote + ' días'
  if (field === 'precioHora' && /^\d+(?:[.,]\d{1,2})?$/.test(quote) &&
    /€|\b(euros?|precio|tarifa|cobro|importe)\b/.test(rest)) {
    return (previous.draft.precioFijo ? 'precio fijo ' : 'tarifa ') + quote
  }
}
