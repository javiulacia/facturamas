import { getFinanceReport } from './financeSummary'
import { invoiceSources, isRepeat } from './repeatInvoice'
import { isRecurringPlan } from './domain/recurrence'
import { quarterTool } from './quarterTools'
import { compareSales } from './salesCompare'
import { accountingIntent } from './accountingToolsQuery'
import { accountingTool, runAccountingTool } from './accountingTools'
import { profileTool, runProfileTool } from './profileTools'
import type { Profile } from '../types'
import { checkCurrency, draftSchema, type AssistantDraft, type DraftKind } from './domain/documents'
import type { Work, Reply } from './domain/conversation'
import { scheduleDraft, scheduleRule } from './schedule'
import { converse, request } from './native'
import { customerTool } from './customerTool'
import { recap, resume, taskContext } from './workContext'
import { editProposal } from './editProposal'
import { consult, followUp, reportContinuation, salesFilter } from './reports'

export type Chat = { profile: Profile; review: (kind: DraftKind, draft: AssistantDraft) => void }
type TurnOptions = {
  profile?: Profile
  work?: Work
  session?: string
  onPartial?: (text: string) => void
}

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
  { profile, work = {}, session, onPartial }: TurnOptions = {}): Promise<Reply> {
  const previous = work.active === 'sales' ? work.report?.reference : undefined
  const quarter = work.active === 'quarter' ? work.quarter : undefined
  signal.throwIfAborted()
  if (profile && profile.id !== id) throw Error('Vuelve a elegir tu perfil.')
  if (!profile) {
    if (profileTool(question)) return { type: 'lookup', question, result: await runProfileTool(id, question, signal) }
    return { type: 'report', report: await consult(id, question, signal, previous) }
  }
  const decision = await converse(id, question, signal, {
    session, onPartial, focus: work.focus, recent: work.recent, context: taskContext(work),
  })
  // Neither a chat response nor a recap authorizes a profile read. An
  // explicit correction can still be checked against the in-memory draft.
  if (decision.mode === 'chat') {
    const change = work.proposal && await editProposal(profile, work.proposal, question.trim(), signal, decision.mode)
    return change || { type: 'message', text: decision.text }
  }
  if (decision.mode === 'finance') {
    checkAction(question)
    const { mode: _mode, ...filters } = decision
    const result = await getFinanceReport(id, filters, signal)
    return { type: 'lookup', question, result, finance: filters.topic }
  }
  if (decision.mode === 'clarify' && decision.text?.endsWith('?')) {
    checkAction(question)
    return { type: 'message', text: decision.text }
  }
  if (decision.mode === 'resume') return resume(work, decision.target)
  if (decision.mode === 'recap') return recap(work, decision.text)

  // The model requests an operation. The local adapter must independently
  // validate its arguments before it is allowed to read any profile data.
  const text = question.trim()
  if ('edit' in decision && decision.edit === 'undo') {
    if (work.proposal?.kind === decision.mode) return { type: 'undo' }
    throw Error('Esta conversación no tiene un cambio de borrador que se pueda deshacer.')
  }
  if (decision.mode === 'customer') return customerTool(id, text, decision, work, signal)
  const continuation = previous && reportContinuation(text)
  if (previous) {
    const result = await compareSales(id, text, signal, previous, decision.mode)
    if (result) return { type: 'lookup', question, result, retainReport: true }
  }
  if (!continuation) {
    const specific = contextualList(text, work.pendingList)
    if (specific) return { type: 'lookup', question, pendingList: work.pendingList,
      result: work.pendingList === 'budgets'
        ? await runProfileTool(id, specific, signal) : await runAccountingTool(id, specific, signal) }
    const quarterly = await quarterTool(profile, text, signal, quarter, decision.mode)
    if (quarterly) return { type: 'lookup', question, ...quarterly }
    if (!quarter && /^[¿ ]*y (?:el )?iva[?.! ]*$/i.test(text)) {
      if (work.report || work.quarter) return resume(work)
      return { type: 'message', text: '¿Quieres consultar el IVA de las ventas o el desglose de los libros de un trimestre?' }
    }
    const lookup = profileTool(text)
    if (lookup && lookup !== 'Clientes') {
      return { type: 'lookup', question, result: await runProfileTool(id, text, signal),
        pendingList: lookup === 'Presupuestos' ? 'budgets' : undefined }
    }
    if (isRepeat(text)) {
      return { type: 'repeat', question, sources: await invoiceSources(profile, text, signal, work.taxId) }
    }
    if (isRecurringPlan(text)) return { type: 'calendar', question: text }
    if (work.proposal) {
      const change = await editProposal(profile, work.proposal, text, signal, decision.mode)
      if (change) return change
    }
    if (accountingTool(text)) {
      const tool = accountingIntent(text)
      return { type: 'lookup', question, result: await runAccountingTool(id, text, signal),
        pendingList: tool === 'expense' || tool === 'bank' ? tool : undefined }
    }
    // A quoted customer can look like a month, status or document number.
    // Ask the sales extractor to confirm it before reading any invoices.
    if (decision.mode === 'lookup' && /\bfacturas\b/iu.test(text) && /["«“]/.test(text)) {
      checkAction(text)
      return { type: 'report', report: await consult(id, text, signal) }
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
function contextualList(question: string, list: Work['pendingList']) {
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
