import { invoiceSources, isRepeat } from './repeatInvoice'
import { isRecurringPlan } from './RecurringPlan'
import { quarterTool, type QuarterContext } from './quarterTools'
import { compareSales } from './salesCompare'
import { accountingIntent } from './accountingToolsQuery'
import { accountingTool, runAccountingTool } from './accountingTools'
import type { Lookup } from './LookupAnswer'
import { profileTool, runProfileTool } from './profileTools'
import type { Profile, Invoice } from '../types'
import { checkCurrency, draftSchema, request, type AssistantDraft, type DraftKind } from './model'
import { scheduleDraft, scheduleRule } from './schedule'
import { converse, type Dialogue } from './dialogue'
import type { Proposal } from './draftTurns'
import { customerTool } from './customerTool'
import { recap, taskContext, type Search } from './workContext'
import { editProposal } from './editProposal'
import { consult, followUp, reportContinuation, salesFilter, type Intent } from './reports'

export type Chat = { profile: Profile; review: (kind: DraftKind, draft: AssistantDraft) => void }
export type ReportAnswer = Awaited<ReturnType<typeof consult>>
export type Thread = Dialogue & {
  proposal?: Proposal
  search?: Search
  quarter?: QuarterContext
  pendingList?: 'bank' | 'expense' | 'budgets'
}
export type Reply =
  | { type: 'message'; text: string; reset?: boolean }
  | { type: 'recap'; text: string }
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup; search?: Search; applied?: Proposal; quarter?: QuarterContext; pendingList?: Thread['pendingList']; retainReport?: boolean }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'undo' }
  | { type: 'client-change'; cliente: string; sourceTaxId?: string }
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
  const decision = await converse(id, question, signal, { ...thread, context: taskContext(thread) })

  // The model requests an operation. The local adapter must independently
  // validate its arguments before it is allowed to read any profile data.
  const text = question.trim()
  if ('edit' in decision && decision.edit === 'undo') {
    if (thread.proposal?.kind === decision.mode) return { type: 'undo' }
    throw Error('Esta conversación no tiene un cambio de borrador que se pueda deshacer.')
  }
  if (decision.mode === 'customer') return customerTool(id, text, decision, thread, signal)
  const continuation = previous && reportContinuation(text)
  if (previous) {
    const result = await compareSales(id, text, signal, previous, decision.mode)
    if (result) return { type: 'lookup', question, result, retainReport: true }
  }
  if (!continuation) {
    const specific = contextualList(text, thread.pendingList)
    if (specific) return { type: 'lookup', question, pendingList: thread.pendingList,
      result: thread.pendingList === 'budgets'
        ? await runProfileTool(id, specific, signal) : await runAccountingTool(id, specific, signal) }
    const quarterly = await quarterTool(profile, text, signal, thread.quarter, decision.mode)
    if (quarterly) return { type: 'lookup', question, ...quarterly }
    if (!thread.quarter && /^[¿ ]*y (?:el )?iva[?.! ]*$/i.test(text)) {
      return { type: 'message', text: '¿Quieres consultar el IVA de las ventas o el desglose de los libros de un trimestre?' }
    }
    const lookup = profileTool(text)
    if (lookup && lookup !== 'Clientes') {
      return { type: 'lookup', question, result: await runProfileTool(id, text, signal),
        pendingList: lookup === 'Presupuestos' ? 'budgets' : undefined }
    }
    if (isRepeat(text)) {
      return { type: 'repeat', question, sources: await invoiceSources(profile, text, signal, previousTaxId) }
    }
    if (isRecurringPlan(text)) return { type: 'calendar', question: text }
    if (thread.proposal) {
      const change = await editProposal(profile, thread.proposal, text, signal, decision.mode)
      if (change) return change
    }
    if (decision.mode === 'recap') return recap(thread, decision.text)
    if (decision.mode === 'clarify' && decision.text?.endsWith('?')) {
      checkAction(text)
      return { type: 'message', text: decision.text }
    }
    if (decision.mode === 'chat') return { type: 'message', text: decision.text }
    if (accountingTool(text)) {
      const tool = accountingIntent(text)
      return { type: 'lookup', question, result: await runAccountingTool(id, text, signal),
        pendingList: tool === 'expense' || tool === 'bank' ? tool : undefined }
    }
    if (decision.mode === 'accounting' && salesFilter(text)) {
      checkAction(text)
      return { type: 'report', report: await consult(id, text, signal) }
    }
    if (decision.mode === 'compare' || decision.mode === 'accounting' || decision.mode === 'lookup') {
      throw Error('¿Qué dato quieres revisar? Indica el periodo o el nombre que falta para localizarlo.')
    }
    const safe = checkAction(text)
    if (/\b(?:presupuesto|oferta)\b/.test(safe) && /\bfactura\b/.test(safe)) throw Error(clarify)
    // A validated recurrence must never be offered as a one-off invoice.
    const recurring = /\b(?:cada (?:dia \d+|mes|semana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)|mensual(?:mente)?|semanal(?:mente)?|todos los meses|todas las semanas)\b/.test(safe)
    const kind = decision.mode === 'invoices' && recurring ? 'invoice-schedules' : decision.mode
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

// Expand only a complete filter of the current list. An independent request
// must never inherit the previous list or silently lose one of its filters.
function contextualList(question: string, list: Thread['pendingList']) {
  if (!list) return
  const filter = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/^[¿¡ ]+|[?!. ]+$/g, '').replace(/^(?:y )?(?:ahora )?(?:solo )?(?:los |las )?/, '')
  if (list === 'budgets') {
    if (/^(?:enviados|aceptados|abiertos|borradores)$/.test(filter)) return 'Presupuestos ' + filter
    return
  }
  if (/^(?:(?:de|del|en) )?(?:(?:este|el|ultimo) )?(?:trimestre|mes|ano)(?: pasado| anterior| actual)?$/.test(filter)) {
    return (list === 'expense' ? 'Gastos sin contabilizar ' : 'Movimientos sin conciliar ') + filter
  }
}
