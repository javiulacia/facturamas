import { invoiceSources, isRepeat } from './repeatInvoice'
import { isRecurringPlan } from './RecurringPlan'
import { accountingTool, runAccountingTool } from './accountingTools'
import type { Lookup } from './LookupAnswer'
import { profileTool, runProfileTool } from './profileTools'
import { z } from 'zod'
import type { Profile, Invoice } from '../types'
import { checkCurrency, draftSchema, request, type AssistantDraft, type DraftKind } from './model'
import { scheduleDraft, scheduleRule } from './schedule'
import { converse, emptyDraft, smallTalk, wantsGuidance, type Exchange } from './dialogue'
import { continueDraft, type Proposal } from './draftTurns'
import { consult, followUp, reportContinuation, type Intent } from './reports'

export type Chat = { profile: Profile; review: (kind: DraftKind, draft: AssistantDraft) => void }
export type ReportAnswer = Awaited<ReturnType<typeof consult>>
export type Thread = { proposal?: Proposal; recent?: Exchange[] }
export type Reply =
  | { type: 'message'; text: string; reset?: boolean }
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'proposal'; kind: DraftKind; draft: AssistantDraft }

const routeSchema = z.object({ mode: z.enum(['query', 'invoices', 'budgets', 'invoice-schedules', 'chat', 'clarify']) })
const clarify = '¿Quieres consultar facturas o preparar una factura, un presupuesto o una programación? Indica una sola tarea o elige el modo arriba.'

export function checkAction(question: string) {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
  if (/\b(?:borr(?:a|ar|ame|alas|as)|elimin\w*|anul\w*|modific\w*|rectific\w*|actualiz\w*|marc[ae]\w*|envi(?:a|e)\w*|publica\w*|guard(?:a|ar)\w*|cambia\w*|paga(?:me)?|cobra(?:me)?)\b/.test(text)) {
    throw Error('Solo puedo consultar y preparar borradores para revisar. Realiza esa acción en el formulario correspondiente.')
  }
  return text
}

async function route(id: string, question: string, signal: AbortSignal, previous?: Intent) {
  const text = checkAction(question)
  const budget = /\b(?:presupuest[ao]|oferta|cotizacion|propuesta comercial)\b/.test(text)
  const recurring = /\b(?:programa(?:me|r)?|recurrente|cada|todos los meses|todas las semanas)\b/.test(text)
  const create = /\b(?:prepara\w*|haz(?:le|me)?|crea\w*|genera\w*|factura(?:le|me|r)|emite\w*|nuev[ao]|presupuesta\w*)\b/.test(text)
  if (budget && (recurring || /\bfactura\b/.test(text))) throw Error(clarify)
  if (budget && (create || /^presupuesto\b/.test(text))) return 'budgets'
  if (recurring && (create || /\bcada (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|dia|mes|semana|\d+ meses)\b/.test(text))) return 'invoice-schedules'
  if (/^factura (?:las |los |a |para |unas? |\d)/.test(text)) return 'invoices'
  if (create && /\b(?:factura(?:le|me|r)?|horas?|euros?)\b|€/.test(text)) return 'invoices'
  if ((previous && followUp(question)) || /\b(?:facturas|facturado|facture|cobros|deben|pendientes|facturacion)\b/.test(text)) return 'query'
  // Only free text goes to the classifier. Its answer cannot select an API,
  // client, profile, amount or any operation with side effects.
  const { mode } = await request(id, 'route', question, routeSchema, signal)
  if (mode === 'clarify') throw Error(clarify)
  // Conversational messages misclassified as reports cannot trigger a
  // broad read of all invoices. Require some link to a financial question.
  if (mode === 'query' && !/\b(?:factur\w*|vend\w*|venta\w*|cliente\w*|debe\w*|deuda\w*|pag\w*|cobr\w*|ranking|ingres\w*|gast\w*|impag\w*|iva|irpf|retencion\w*|adeud\w*|vencid\w*|zip|pdf)\b/.test(text)) return 'chat'
  return mode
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
  const text = question.replace(/^[¡¿\s]*(?:hola+|buenas(?: tardes| noches)?|buenos d[ií]as)[\s,!:;.]+/i, '').trim() || question
  const greeting = smallTalk(question) ?? smallTalk(text)
  if (greeting) return { type: 'message', text: greeting }
  if (/^(?:cancelar?|olvida (?:eso|el borrador)|empezar de nuevo|empecemos de nuevo)[.!\s]*$/i.test(question)) {
    return { type: 'message', text: 'De acuerdo, empezamos de nuevo. ¿Qué necesitas?', reset: true }
  }
  if (profile && wantsGuidance(text, thread.recent)) return converse(id, text, signal, thread.recent)
  if (profileTool(text) && !(thread.proposal && /^(?:el )?(?:cliente|nif)(?: es)?[: ]+/i.test(text))) {
    return { type: 'lookup', question, result: await runProfileTool(id, text, signal) }
  }
  if (profile && !(previous && reportContinuation(text))) {
    if (isRepeat(text)) {
      return { type: 'repeat', question, sources: await invoiceSources(profile, text, signal, previousTaxId) }
    }
    if (isRecurringPlan(text)) return { type: 'calendar', question: text }
    if (accountingTool(text)) {
      return { type: 'lookup', question, result: await runAccountingTool(id, text, signal) }
    }
    const change = thread.proposal && continueDraft(profile, thread.proposal, text, signal)
    if (change) return change
    const start = emptyDraft(text)
    if (start) return { type: 'proposal', kind: start, draft: {
      cliente: '', concepto: '', precioHora: null, horas: null, vencimientoDias: null, prompt: text,
    } }
    const kind = await route(id, text, signal, previous)
    if (kind === 'chat') return converse(id, text, signal, thread.recent)
    if (kind !== 'query') return { type: 'proposal', kind, draft: await prepareDraft(profile, kind, text, signal) }
  }
  return { type: 'report', report: await consult(id, text, signal, previous) }
}
