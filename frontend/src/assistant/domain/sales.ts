import { z } from 'zod'
import { getDefaultInvoiceDates } from '../../utils'

export const intent = z.object({
  cliente: z.string().trim().max(250),
  estado: z.enum(['all', 'issued', 'paid', 'overdue']),
  accion: z.enum(['list', 'total', 'ranking', 'zip']),
  periodo: z.enum(['all', 'month', 'lastMonth', 'quarter', 'lastQuarter', 'year', 'lastYear',
    'monthToDate', 'quarterToDate', 'yearToDate']),
  mes: z.number().int().min(1).max(12).nullable(),
  hastaMes: z.number().int().min(1).max(12).optional(),
  trimestre: z.number().int().min(1).max(4).optional(),
  anio: z.number().int().min(1900).max(2099).nullable(),
  minimo: z.number().nonnegative().finite().nullable(),
  metrica: z.enum(['total', 'base', 'vat', 'withholding']).optional(),
  moneda: z.string().regex(/^[A-Z]{3}$/).optional(),
}).refine(q => !(q.mes && q.trimestre) && (!q.hastaMes || (q.mes && q.hastaMes > q.mes))
  && (!q.anio || q.periodo === 'all')
  && (!(q.mes || q.trimestre) || ['all', 'year', 'lastYear'].includes(q.periodo)))
// Only Facturamas attaches a resolved period. The native schema strips
// unknown fields, so a model cannot choose the active profile or raw dates.
type Period = { profileId: string; from?: string; to?: string }
export type Intent = z.infer<typeof intent> & { resolved?: Period }
type Customer = { name: string; taxId: string }
type Total = { currency: string; count: number; amount: number }
export interface ReportItem {
  id: string; profileId: string; client: Customer; number: string; status: 'paid' | 'issued'
  issueDate: string; dueDate: string; grandTotal: number; currency: string
  subtotal?: number; vatAmount?: number; withholdingAmount?: number
}
export interface Report {
  items: ReportItem[]
  totals: Total[]
  ranking: (Total & { client: Customer })[]
}

export const metrics = {
  total: { label: 'Total final con IVA menos retenciones', field: 'grandTotal' },
  base: { label: 'Base sin IVA', field: 'subtotal' },
  vat: { label: 'IVA de las ventas', field: 'vatAmount' },
  withholding: { label: 'Retenciones', field: 'withholdingAmount' },
} as const

export function dates(query: Intent, now = new Date()) {
  if (query.resolved) return { from: query.resolved.from, to: query.resolved.to }
  const { periodo, mes, anio, trimestre, hastaMes } = query
  if (periodo === 'all' && !mes && !trimestre && !anio) return {}
  const year = anio ?? now.getFullYear() - (periodo === 'lastYear' ? 1 : 0)
  const length = mes ? (hastaMes ?? mes) - mes + 1 : trimestre || /quarter/i.test(periodo) ? 3 : /month/i.test(periodo) ? 1 : 12
  const previous = periodo === 'lastMonth' || periodo === 'lastQuarter'
  const start = mes ? mes - 1 : trimestre ? (trimestre - 1) * 3
    : Math.floor(now.getMonth() / length) * length - (previous ? length : 0)
  return {
    from: getDefaultInvoiceDates(new Date(year, start, 1)).issueDate,
    to: getDefaultInvoiceDates(periodo.endsWith('ToDate') ? now : new Date(year, start + length, 0)).issueDate,
  }
}

export function singleCustomer(items: ReportItem[]) {
  const first = items[0]?.client
  return first && first.name && items.every(({ client }) =>
    first.taxId === client.taxId && first.name === client.name) ? first : null
}

export const states = { all: 'Todos los estados', issued: 'Pendientes', paid: 'Cobradas', overdue: 'Vencidas sin cobrar' }

export interface ReportAnswer {
  data: Report
  question: string
  filters: string
  query: Intent
  reference: Intent & { resolved: Period }
  metric: typeof metrics[keyof typeof metrics]
}

export type Summary = { invoiced: bigint; paid: bigint }

export function annualTotals(items: ReportItem[], profileId: string, from: string, to: string) {
  const totals = new Map<string, Summary>()
  for (const invoice of items) {
    const cents = Math.round(invoice.grandTotal * 100)
    if (invoice.profileId !== profileId || invoice.issueDate < from || invoice.issueDate > to ||
      !/^[A-Z]{3}$/.test(invoice.currency) || !Number.isSafeInteger(cents) || Math.abs(cents) >= 2 ** 52) {
      throw Error('Informe incorrecto.')
    }
    const summary = totals.get(invoice.currency) ?? { invoiced: 0n, paid: 0n }
    summary.invoiced += BigInt(cents)
    if (invoice.status === 'paid') summary.paid += BigInt(cents)
    totals.set(invoice.currency, summary)
  }
  return totals
}
