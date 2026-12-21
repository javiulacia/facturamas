import type { InvoiceLine, BillingUnit } from '../types'
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import type { ScheduleRule } from './schedule'
import { readPreference, savePreference } from '../utils/preferences'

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
export type Task = 'status' | 'route' | 'chat' | 'amend' | 'draft' | 'query' | 'expense' | 'rewrite' | 'reminder'
export type AssistantMode = DraftKind | 'query' | 'chat'
export type Bridge = (profile: string, key: string, task: Task | 'cancel', prompt: string) => Promise<unknown>

const subscribers = new Set<() => void>()
function subscribe(callback: () => void) {
  subscribers.add(callback)
  return () => { subscribers.delete(callback) }
}
const preference = (id: string) => 'fm.assistant.' + id
export function useEnabled(id: string) {
  const available = useContext(AvailabilityContext).status?.available
  const preferred = useSyncExternalStore(subscribe, () =>
    !!window.invoicesDesktop?.assistant && readPreference(preference(id)) === 'true')
  return !!available && preferred
}

export function setEnabled(id: string, enabled: boolean) {
  savePreference(preference(id), enabled ? 'true' : '')
  subscribers.forEach(update => update())
}

export async function request<T>(id: string, task: Task, prompt: string, schema: z.ZodType<T>, signal: AbortSignal) {
  const bridge = window.invoicesDesktop?.assistant
  if (!bridge) throw Error('Se necesita Facturamas para macOS.')
  const key = crypto.randomUUID()
  const cancel = () => { void bridge(id, key, 'cancel', '').catch(() => {}) }
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await bridge(id, key, task, prompt)
    signal.throwIfAborted()
    const failure = z.object({ error: z.string() }).safeParse(result)
    if (failure.success) throw Error(failure.data.error)
    const parsed = schema.safeParse(result)
    if (!parsed.success && task === 'expense') throw Error('Prueba con otra imagen o registra el gasto manualmente.')
    if (!parsed.success) throw Error('No se pudieron interpretar los datos. Prueba con una frase más sencilla.')
    return parsed.data
  } finally { signal.removeEventListener('abort', cancel) }
}

const statusSchema = z.object({ available: z.boolean(), reason: z.string().optional() })
export function useModelStatus(id: string) {
  const check = !!window.invoicesDesktop?.assistant
  const [revision, retry] = useState(0)
  const [status, setStatus] = useState<z.infer<typeof statusSchema>>()
  useEffect(() => {
    const controller = new AbortController()
    if (check) void request(id, 'status', '', statusSchema, controller.signal)
      .then(setStatus).catch(() => {
        if (!controller.signal.aborted) setStatus({ available: false, reason: 'No se pudo consultar Apple Intelligence.' })
      })
    return () => controller.abort()
  }, [id, check, revision])
  useEffect(() => {
    const recheck = () => retry(value => value + 1)
    window.addEventListener('facturamas:unlocked', recheck)
    window.addEventListener('focus', recheck)
    return () => {
      window.removeEventListener('facturamas:unlocked', recheck)
      window.removeEventListener('focus', recheck)
    }
  }, [])
  return { status, refresh: () => retry(value => value + 1) }
}

export const AvailabilityContext = createContext<ReturnType<typeof useModelStatus>>({
  status: undefined, refresh: () => {},
})
export const useAvailability = () => useContext(AvailabilityContext)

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
