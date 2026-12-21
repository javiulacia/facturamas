import type { InvoiceSchedule } from '../../types'

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const normalize = (value: string) => value.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')

export function isRecurringPlan(question: string) {
  const text = normalize(question)
  const recurring = /\b(?:facturas (?:recurrentes|periodicas|programadas)|programaciones|emisiones recurrentes)\b/.test(text)
  return recurring && /\b(?:prepara(?:me|r)?|plan(?:ifica(?:me|r)?)?|prevision|revisa(?:r)?|proximas|calendario|muestra(?:me)?|cuando|que facturas|ver)\b/.test(text)
}

export function initialMonth(question: string) {
  const text = normalize(question)
  const words = new Set(text.split(/\W+/))
  const named = months.filter(month => words.has(month))
  const years = text.match(/\b[1-9]\d{3}\b/g) ?? []
  const last = /\b(?:mes (?:anterior|pasado)|pasado mes)\b/.test(text)
  const next = /\b(?:proximo mes|mes (?:proximo|que viene))\b/.test(text)
  const current = /\b(?:este mes|mes actual)\b/.test(text)
  if (named.length + Number(last) + Number(next) + Number(current) > 1 || years.length > 1 ||
      (years.length && !named.length) || /\b(?:trimestre|semana|semestre|ayer|manana|hoy|ano)\b/.test(text) ||
      /\b\d{1,2}\b/.test(text)) return ''
  const now = new Date()
  const month = named.length ? months.indexOf(named[0]) : now.getMonth() + Number(next) - Number(last)
  const year = years[0] || String(now.getFullYear() + Number(!!named.length && month < now.getMonth()) + Math.floor(month / 12))
  return year + '-' + String((month + 12) % 12 + 1).padStart(2, '0')
}

export interface ForecastEntry { id: string; client: string; name: string; dates: string[] }

function instant(value?: string | Date) {
  if (!value || String(value).startsWith('0001-01-01')) return null
  const time = new Date(value)
  if (!Number.isFinite(time.getTime())) throw Error()
  if (typeof value === 'string' && time.toISOString().slice(0, 10) !== value.slice(0, 10)) throw Error()
  return time
}

// Mirror GetDueSchedules and advanceScheduleDate. Mongo stores UTC instants.
// Go's AddDate normalizes 31 January + one month into March, without clamping.
function occurrences(row: InvoiceSchedule, month: string, now: number) {
  const next = instant(row.nextRunDate)
  const end = instant(row.endDate)
  if (!next || (end && end.getTime() < now)) return []
  if (!['weekly', 'monthly'].includes(row.frequency) || !Number.isSafeInteger(row.interval) || row.interval <= 0) throw Error()
  const from = Date.parse(month + '-01T00:00:00Z')
  const until = new Date(from)
  until.setUTCMonth(until.getUTCMonth() + 1)
  const dates: string[] = []
  while (next < until && (!end || next <= end)) {
    const current = next.getTime()
    if (row.frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7 * row.interval)
    else next.setUTCMonth(next.getUTCMonth() + row.interval)
    if (!(next.getTime() > current) || next.getUTCFullYear() > 9999) throw Error()
    if (current >= from) dates.push(new Date(current).toISOString().slice(0, 10))
  }
  return dates
}

export function forecast(data: InvoiceSchedule[], profileId: string, month: string) {
  if (!Array.isArray(data)) throw Error()
  const now = Date.now()
  const entries: ForecastEntry[] = []
  const ids = new Set<string>()
  for (const row of data) {
    if (row.profileId !== profileId || typeof row.active !== 'boolean') throw Error()
    if (!row.active) continue
    const { id, name, client } = row
    if (!id || !/^(?!0{24})[a-f0-9]{24}$/i.test(id) || ids.has(id) || !client?.name?.trim() || !name?.trim()) throw Error()
    ids.add(id)
    const dates = occurrences(row, month, now)
    if (dates.length) entries.push({ id, name, client: client.name, dates })
  }
  return entries.sort((a, b) => a.dates[0].localeCompare(b.dates[0]))
}
