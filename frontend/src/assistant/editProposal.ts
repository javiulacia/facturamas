import { z } from 'zod'
import type { Profile } from '../types'
import { checkCurrency, request } from './model'
import { continueDraft, DraftPhraseError, type Proposal } from './draftTurns'

const amendment = z.object({
  field: z.enum(['horas', 'precioHora', 'concepto', 'cliente', 'vencimientoDias', 'unknown']),
  value: z.string().trim().max(250),
  change: z.enum(['replace', 'add']),
})

const normalize = (text: string) => text.normalize('NFC').trim().toLocaleLowerCase('es')

// A model suggestion must quote the user's value, without selecting part of
// another number, splitting a range, or silently dropping a second amount.
function command(text: string, patch: z.infer<typeof amendment>, previous: Proposal) {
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

export async function editProposal(profile: Profile, previous: Proposal, text: string, signal: AbortSignal, mode: string) {
  const { draft } = previous
  if (draft.repeat || draft.schedule || previous.kind === 'invoice-schedules' || /[¿?]/.test(text)) return null
  const document = mode === 'invoices' || mode === 'budgets'
  // Short answers that are also possible conversations require a document
  // intent. An explicit quantity or named field can be verified independently.
  const explicit = /\d|\b(horas?|fueron|precio|concepto|cliente|tarifa|validez|plazo|vencimiento|súmale|añade)\b/iu.test(text)
  if (!document && !explicit) return null
  const apply = (phrase: string) => {
    // Keep an explicitly selected identity bound to the same client.
    const input = draft.sourceTaxId ? { ...previous, draft: { ...draft, sourceTaxId: undefined } } : previous
    const next = continueDraft(profile, input, phrase, signal)
    if (next?.type === 'proposal' && draft.sourceTaxId) {
      if (next.draft.cliente !== draft.cliente) return { type: 'client-change' as const, cliente: next.draft.cliente }
      next.draft.sourceTaxId = draft.sourceTaxId
    }
    return next
  }
  try {
    const change = apply(text)
    if (change) return change
  } catch (reason) {
    if (!(reason instanceof DraftPhraseError) || !document || draft.lines) throw reason
  }
  if (!document || /\b(factura|presupuesto|programación|emite|envía|guarda|cobra|borra|elimina)\b/i.test(text)) return null
  if (draft.lines?.length) throw Error('Indica el número de línea y el dato que quieres corregir.')
  checkCurrency(text, profile.defaultCurrency || 'EUR')
  const patch = await request(profile.id!, 'amend', text, amendment, signal)
  const verified = command(text, patch, previous)
  if (verified) {
    const next = apply(verified)
    if (next) return next
  }
  throw Error('He conservado la propuesta. ¿Qué dato quieres cambiar y cuál es su nuevo valor?')
}

export function changeClient(previous: Proposal, cliente: string, keep: boolean, sourceTaxId?: string): Proposal {
  const { kind, draft } = previous
  // An old prompt can contain names, amounts, dates or document references.
  // Transfer only the fields explicitly approved in the confirmation.
  return { type: 'proposal', kind, draft: {
    prompt: '', cliente, sourceTaxId, concepto: keep ? draft.concepto : '',
    precioHora: keep ? draft.precioHora : null, horas: keep ? draft.horas : null,
    precioFijo: keep && draft.precioFijo, lines: keep ? draft.lines : undefined, vencimientoDias: null,
  } }
}
