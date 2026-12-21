import { invoiceSources, isRepeat } from './repeatInvoice'
import { isRecurringPlan } from './RecurringPlan'
import { accountingTool, runAccountingTool } from './accountingTools'
import type { Lookup } from './LookupAnswer'
import { profileTool, runProfileTool } from './profileTools'
import type { Profile, Invoice } from '../types'
import { checkCurrency, draftSchema, request, type AssistantDraft, type DraftKind } from './model'
import { scheduleDraft, scheduleRule } from './schedule'
import { converse, type Dialogue } from './dialogue'
import { continueDraft, type Proposal } from './draftTurns'
import { consult, followUp, reportContinuation, type Intent } from './reports'

export type Chat = { profile: Profile; review: (kind: DraftKind, draft: AssistantDraft) => void }
export type ReportAnswer = Awaited<ReturnType<typeof consult>>
export type Thread = Dialogue & { proposal?: Proposal }
export type Reply =
  | { type: 'message'; text: string; reset?: boolean }
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'proposal'; kind: DraftKind; draft: AssistantDraft }

const clarify = '¿Quieres consultar facturas o preparar una factura, un presupuesto o una programación? Indica una sola tarea o elige el modo arriba.'

export function checkAction(question: string) {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
  if (/\b(?:borr(?:a|ar|ame|alas|as)|elimin\w*|anul\w*|modific\w*|rectific\w*|actualiz\w*|marc[ae]\w*|envi(?:a|e)\w*|publica\w*|guard(?:a|ar)\w*|cambia\w*|paga(?:me)?|cobra(?:me)?)\b/.test(text)) {
    throw Error('Solo puedo consultar y preparar borradores para revisar. Realiza esa acción en el formulario correspondiente.')
  }
  return text
}

export async function prepareDraft(profile: Profile, kind: DraftKind, prompt: string, signal: AbortSignal) {
  const currency = profile.defaultCurrency || 'EUR'
  checkCurrency(prompt, currency)
  const schedule = kind === 'invoice-schedules' ? scheduleRule(prompt, currency) : undefined
  const draft = await request(profile.id!, 'draft', prompt.trim(), draftSchema, signal)
  const proposal = { ...draft, prompt }
  return schedule ? scheduleDraft(proposal, schedule) : proposal
}

export async function respond(id: string, question: string, signal: AbortSignal,
  previous?: Intent, profile?: Profile, previousTaxId?: string, thread: Thread = {}): Promise<Reply> {
  signal.throwIfAborted()
  if (profile && profile.id !== id) throw Error('Vuelve a elegir tu perfil.')
  if (!profile) {
    if (profileTool(question)) return { type: 'lookup', question, result: await runProfileTool(id, question, signal) }
    return { type: 'report', report: await consult(id, question, signal, previous) }
  }
  const decision = await converse(id, question, signal, thread)
  if (decision.mode === 'chat') return { type: 'message', text: decision.text }

  // The model requests an operation. The local adapter must independently
  // validate its arguments before it is allowed to read any profile data.
  const text = question.trim()
  const continuation = previous && reportContinuation(text)
  if (!continuation) {
    if (profileTool(text) && !(thread.proposal && /^(?:el )?(?:cliente|nif)(?: es)?[: ]+/i.test(text))) {
      return { type: 'lookup', question, result: await runProfileTool(id, text, signal) }
    }
    if (isRepeat(text)) {
      return { type: 'repeat', question, sources: await invoiceSources(profile, text, signal, previousTaxId) }
    }
    if (isRecurringPlan(text)) return { type: 'calendar', question: text }
    if (accountingTool(text)) {
      return { type: 'lookup', question, result: await runAccountingTool(id, text, signal) }
    }
    const change = thread.proposal && continueDraft(profile, thread.proposal, text, signal)
    if (change) return change
    const safe = checkAction(text)
    if (/\b(?:presupuesto|oferta)\b/.test(safe) && /\bfactura\b/.test(safe)) throw Error(clarify)
    const kind = decision.mode
    if (kind === 'invoices' || kind === 'budgets' || kind === 'invoice-schedules') {
      return { type: 'proposal', kind, draft: await prepareDraft(profile, kind, text, signal) }
    }
    if (kind !== 'query' || !((previous && followUp(text)) ||
      /\b(?:factur\w*|vend\w*|venta\w*|cliente\w*|debe\w*|deuda\w*|pag\w*|cobr\w*|ranking|ingres\w*|impag\w*|iva|irpf|retencion\w*|adeud\w*|vencid\w*|zip|pdf)\b/.test(safe))) {
      throw Error(clarify)
    }
  }
  return { type: 'report', report: await consult(id, text, signal, previous) }
}
