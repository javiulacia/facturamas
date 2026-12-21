import { invoiceSources, isRepeat } from './repeatInvoice'
import { isRecurringPlan } from './RecurringPlan'
import { accountingTool, runAccountingTool } from './accountingTools'
import type { Lookup } from './LookupAnswer'
import { profileTool, runProfileTool } from './profileTools'
import { z } from 'zod'
import type { Profile, Invoice } from '../types'
import { checkCurrency, draftSchema, request, type AssistantDraft, type DraftKind } from './model'
import { scheduleDraft, scheduleRule } from './schedule'
import { consult, followUp, type Intent } from './reports'

export type Chat = { profile: Profile; review: (kind: DraftKind, draft: AssistantDraft) => void }
export type ReportAnswer = Awaited<ReturnType<typeof consult>>
export type Reply =
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'proposal'; kind: DraftKind; draft: AssistantDraft }

const routeSchema = z.object({ mode: z.enum(['query', 'invoices', 'budgets', 'invoice-schedules', 'clarify']) })
const clarify = '¿Quieres consultar facturas o preparar una factura, un presupuesto o una programación? Indica una sola tarea o elige el modo arriba.'

export function checkAction(question: string) {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
  if (/\b(?:borr(?:a|ar)\w*|elimin\w*|anul\w*|modific\w*|rectific\w*|actualiz\w*|marc[ae]\w*|envi(?:a|e)\w*|publica\w*|guard(?:a|ar)\w*|cambia\w*|paga(?:r|me)?|cobra(?:r|me)?)\b/.test(text)) {
    throw Error('Solo puedo consultar y preparar borradores para revisar. Realiza esa acción en el formulario correspondiente.')
  }
  return text
}

async function route(id: string, question: string, signal: AbortSignal) {
  const text = checkAction(question)
  const budget = /\b(?:presupuest[ao]|oferta|cotizacion|propuesta comercial)\b/.test(text)
  const recurring = /\b(?:programa(?:me|r)?|recurrente|cada|todos los meses|todas las semanas)\b/.test(text)
  const create = /\b(?:prepara\w*|haz(?:le|me)?|crea\w*|genera\w*|factura(?:le|me|r)|emite\w*|nuev[ao]|presupuesta\w*)\b/.test(text)
  if (budget && (recurring || /\bfactura\b/.test(text))) throw Error(clarify)
  if (budget && (create || /^presupuesto\b/.test(text))) return 'budgets'
  if (recurring && (create || /\bcada (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|dia|mes|semana|\d+ meses)\b/.test(text))) return 'invoice-schedules'
  if (/^factura (?:las |los |a |para |unas? |\d)/.test(text)) return 'invoices'
  if (create && /\b(?:factura(?:le|me|r)?|horas?|euros?)\b|€/.test(text)) return 'invoices'
  if (followUp(question) || /\b(?:facturas|facturado|facture|cobros|deben|pendientes|facturacion)\b/.test(text)) return 'query'
  // Only free text goes to the classifier. Its answer cannot select an API,
  // client, profile, amount or any operation with side effects.
  const { mode } = await request(id, 'route', question, routeSchema, signal)
  if (mode === 'clarify') throw Error(clarify)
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
  previous?: Intent, profile?: Profile, previousTaxId?: string): Promise<Reply> {
  if (profile && profile.id !== id) throw Error('Vuelve a elegir tu perfil.')
  if (profileTool(question)) {
    return { type: 'lookup', question, result: await runProfileTool(id, question, signal) }
  }
  if (profile) {
    if (isRepeat(question)) {
      return { type: 'repeat', question, sources: await invoiceSources(profile, question, signal, previousTaxId) }
    }
    if (isRecurringPlan(question)) return { type: 'calendar', question }
    // An invoice follow-up such as «¿Y el IVA?» keeps its client and dates.
    // A standalone quarterly question uses the ledger for the entire profile.
    const salesFollowUp = previous && /^[¿\s]*(?:y |ahora )?(?:el |solo el )?iva[?.!]*$/i.test(question) && followUp(question)
    if (!salesFollowUp && accountingTool(question)) {
      return { type: 'lookup', question, result: await runAccountingTool(id, question, signal) }
    }
    const kind = await route(id, question, signal)
    if (kind !== 'query') return { type: 'proposal', kind, draft: await prepareDraft(profile, kind, question, signal) }
  }
  return { type: 'report', report: await consult(id, question, signal, previous) }
}
