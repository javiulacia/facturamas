import type { Profile } from '../types'
import { amendment, checkCurrency, verifiedAmendment, type Proposal } from './domain/documents'
import { request } from './native'
import { continueDraft, DraftPhraseError } from './draftTurns'

export async function editProposal(profile: Profile, previous: Proposal, text: string, signal: AbortSignal, mode: string) {
  const { draft } = previous
  if (draft.repeat || draft.schedule || previous.kind === 'invoice-schedules' || /[¿?]/.test(text)) return null
  const document = mode === 'invoices' || mode === 'budgets'
  // Short answers that are also possible conversations require a document
  // intent. An explicit quantity or named field can be verified independently.
  const explicit = /\d|\b(horas?|fueron|precio|concepto|cliente|tarifa|validez|plazo|d[ií]as?|vencimiento|súmale|añade)\b/iu.test(text)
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
  const verified = verifiedAmendment(text, patch, previous)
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
