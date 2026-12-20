import type { Budget, Invoice, InvoiceSchedule } from '../types'
import { calculateLineTotal } from '../utils'

export interface MonthSummary {
  month: number
  label: string
  invoiced: number
  budgeted: number
  scheduled: number
}

const monthLabels = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

export const series = [
  { key: 'invoiced', label: 'Facturado', title: 'Facturas emitidas y pagadas', path: '/invoices' },
  { key: 'budgeted', label: 'Presupuestado', title: 'Presupuestos abiertos, enviados o aceptados', path: '/budgets' },
  { key: 'scheduled', label: 'Programado', title: 'Emisiones automáticas previstas hasta fin de año', path: '/invoice-schedules' },
] as const

// Only a missing code inherits the profile currency. An invalid code must
// never turn a document into a sale in another currency.
export function currencyOf(code?: string, fallback = 'EUR') {
  if (code != null && typeof code !== 'string') return ''
  const value = code?.trim() || fallback.trim()
  return /^[a-zA-Z]{3}$/.test(value) ? value.toUpperCase() : ''
}

// MongoDB returns UTC timestamps. Never let the Mac's time zone move a document into another month.
export function documentDay(value?: string | Date): string {
  if (!value) return ''
  if (typeof value === 'string') {
    if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return ''
    const day = value.slice(0, 10)
    const parsed = new Date(day)
    // Date silently rolls e.g. 29 February into March in a non-leap year.
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return ''
  }
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return ''
  const day = date.toISOString().slice(0, 10)
  return day === '0001-01-01' ? '' : day
}

// Match the backend's math.Round on stored document totals, including negative credits.
export function cents(amount = 0) {
  return Number.isFinite(amount) ? Math.sign(amount) * Math.round(Math.abs(amount) * 100) : 0
}

export function total(month: MonthSummary) {
  return (cents(month.invoiced) + cents(month.budgeted) + cents(month.scheduled)) / 100
}

function scheduledCents(schedule: InvoiceSchedule) {
  return schedule.lines.reduce((sum, line) => {
    const quantity = schedule.billingUnit === 'service' ? 1 : line.quantity
    return sum + cents(calculateLineTotal(quantity, line.unitPrice, line.vat, line.withholding))
  }, 0)
}

export function forecast(
  invoices: Invoice[], budgets: Budget[], schedules: InvoiceSchedule[],
  year: number, currency: string, fallbackCurrency: string, today: string,
) {
  const selected = currency.trim().toUpperCase()
  const matches = (code: string) => currencyOf(code, fallbackCurrency) === selected
  const monthlyCents = monthLabels.map((label, month) => ({ month, label, invoiced: 0, budgeted: 0, scheduled: 0 }))
  const issued: { day: string; invoice: Invoice }[] = []
  for (const invoice of invoices) {
    if (!matches(invoice.currency) || (invoice.status !== 'issued' && invoice.status !== 'paid')) continue
    const day = documentDay(invoice.issueDate)
    if (!day.startsWith(year + '-')) continue
    monthlyCents[Number(day.slice(5, 7)) - 1].invoiced += cents(invoice.grandTotal)
    issued.push({ day, invoice })
  }
  for (const budget of budgets) {
    if (!matches(budget.currency) || budget.status === 'rejected' || budget.status === 'converted'
      || budget.convertedInvoiceId || documentDay(budget.convertedAt)) continue
    const day = documentDay(budget.validUntil) || documentDay(budget.issueDate)
    if (day.startsWith(year + '-')) monthlyCents[Number(day.slice(5, 7)) - 1].budgeted += cents(budget.grandTotal)
  }

  const first = Math.max(Date.UTC(year, 0, 1), Date.parse(today))
  const last = Date.UTC(year, 11, 31)
  for (const schedule of schedules) {
    if (!schedule.active || !matches(schedule.currency) || first > last) continue
    const start = documentDay(schedule.nextRunDate) || documentDay(schedule.startDate)
    if (!start) continue
    const end = documentDay(schedule.endDate)
    const until = end ? Math.min(last, Date.parse(end)) : last
    const next = new Date(start)
    const interval = Number.isInteger(schedule.interval) && schedule.interval > 0 ? schedule.interval : 1
    const amount = scheduledCents(schedule)
    while (next.getTime() <= until) {
      if (next.getTime() >= first) monthlyCents[next.getUTCMonth()].scheduled += amount
      // Mirror Go AddDate: 31 January + one month rolls into March, without clamping.
      if (schedule.frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7 * interval)
      else next.setUTCMonth(next.getUTCMonth() + interval)
    }
  }

  const months = monthlyCents.map(({ month, label, invoiced, budgeted, scheduled }) => ({
    month, label, invoiced: invoiced / 100, budgeted: budgeted / 100, scheduled: scheduled / 100,
  }))
  const projection = monthlyCents.reduce((sum, m) => sum + m.invoiced + m.budgeted + m.scheduled, 0) / 100
  const latest = issued.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 5).map(row => row.invoice)
  return { months, projection, latest }
}
