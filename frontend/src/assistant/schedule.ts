import type { InvoiceScheduleFrequency } from '../types'
import type { AssistantDraft } from './model'
import { getDefaultInvoiceDates } from '../utils'

export interface ScheduleRule {
  frequency: InvoiceScheduleFrequency
  interval: number
  startDate: string
  servicePrice: number | null
}

const weekdays = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const guidance = 'Indica una sola frecuencia, por ejemplo «cada lunes», «cada día 1» o «cada 2 meses». Elige las fechas de inicio y fin en el formulario.'

// A single explicit price in the profile currency can describe a fixed service.
// Never treat the day of the month, a payment term or an hourly rate as its price.
function servicePrice(text: string, currency: string) {
  const prices = [...text.matchAll(/(?<![\d.,-])(\d+(?:[.,]\d{1,2})?)\s*(€|(?:euros?|[a-z]{3})\b)/g)]
    .filter(([, , code]) => ['€', 'euro', 'euros', 'eur', 'usd', 'gbp', currency.toLowerCase()].includes(code))
  if (prices.length > 1) throw Error('Indica un único precio para la factura recurrente.')
  if (!prices.length) {
    const fixed = text.match(/\b(?:cuota|precio fijo|importe)(?: de)? (\d{1,9}(?:[.,]\d{1,2})?)(?=\s+cada\b|[.!]?$)/)
    return fixed ? Number(fixed[1].replace(',', '.')) : null
  }
  const [, amount, unit] = prices[0]
  if ((unit === '€' || unit.startsWith('eur') ? 'EUR' : unit.toUpperCase()) !== currency.toUpperCase()) {
    throw Error('Indica el importe en la moneda de este perfil.')
  }
  if (/\bhoras?\b|\d\s*h\b|\/h\b/.test(text)) return null
  const value = Number(amount.replace(',', '.'))
  if (value > 1e9) throw Error('Revisa el importe del servicio.')
  return value
}

// Only the user's text controls recurrence. Missing calendar anchors remain
// empty so the user must choose a first date before saving.
export function scheduleRule(prompt: string, currency: string, now = new Date()): ScheduleRule {
  const text = prompt.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
  const numbered = [...text.matchAll(/\bcada (\d+) (mes(?:es)?|semanas?)\b/g)]
  const interval = Number(numbered[0]?.[1] ?? 1)
  const weekdaysFound: string[] = text.match(/\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/g) ?? []
  const dates = [...text.matchAll(/\b(?:dia |(?=\d{1,2} de(?:l| cada)? mes\b))(\d{1,2})\b/g)]
  const monthly = /\b(?:mensual(?:es|mente)?|cada mes|todos los meses|cada dia \d{1,2}|\d{1,2} de(?:l| cada)? mes)\b/.test(text) ||
    numbered.some(m => m[2].startsWith('mes'))
  const weekly = /\b(?:semanal(?:es|mente)?|cada semana|todas las semanas|(?:cada|los) (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))\b/.test(text) ||
    numbered.some(m => m[2].startsWith('semana'))
  if (monthly === weekly || interval < 1 || interval > 52 || numbered.length > 1 || dates.length > 1 ||
      weekdaysFound.length > 1 || (monthly && weekdaysFound.length) || (weekly && dates.length) ||
      /\b(?:desde|hasta|excepto|salvo|durante|diari[ao]|quincenal|trimestral|anual|cada \d+ dias?|dias \d|hoy|manana|proxim[oa])\b/.test(text) ||
      /\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(text) ||
      /\bdia \d+(?: (?:y|o) |,\s*)\d{1,2}\b(?!\s*(?:€|eur|usd|gbp|hora))|\b\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/.test(text)) throw Error(guidance)

  let startDate = ''
  if (dates.length) {
    const day = Number(dates[0][1])
    if (day < 1 || day > 31) throw Error(guidance)
    const next = new Date(now.getFullYear(), now.getMonth() + Number(day < now.getDate()), day)
    if (next.getDate() !== day) throw Error('Ese día no existe en el próximo mes de emisión. Indica «mensual» y elige una fecha en el formulario.')
    startDate = getDefaultInvoiceDates(next).issueDate
  } else if (weekdaysFound.length) {
    const next = new Date(now)
    next.setDate(now.getDate() + (weekdays.indexOf(weekdaysFound[0]) - now.getDay() + 7) % 7)
    startDate = getDefaultInvoiceDates(next).issueDate
  }
  return { frequency: monthly ? 'monthly' : 'weekly', interval, startDate, servicePrice: servicePrice(text, currency) }
}

// The native draft model also sees the calendar. Reject numeric guesses
// sourced from a weekday, interval or day of month rather than a billing field.
export function scheduleDraft(draft: AssistantDraft, schedule: ScheduleRule): AssistantDraft {
  const text = draft.prompt.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const explicit = (value: number | null, pattern: RegExp) => {
    if (value === null) return null
    const matches = [...text.matchAll(pattern)]
    return matches.length === 1 && Number(matches[0][1].replace(',', '.')) === value ? value : null
  }
  return {
    ...draft, schedule,
    horas: explicit(draft.horas, /(?<![\d.,-])(\d+(?:[.,]\d+)?)\s*(?:h|horas?)\b/g),
    precioHora: explicit(draft.precioHora, /(?<![\d.,-])(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur(?:os?)?\b|usd\b|gbp\b|\/h\b|(?:la|por) hora\b)/g),
    vencimientoDias: explicit(draft.vencimientoDias, /(?<![\d.,-])(\d+)\s+dias?\b/g),
  }
}
