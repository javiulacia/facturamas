import { z } from 'zod'
import { apiClient } from '../services/api'
import { formatDate, getDefaultInvoiceDates } from '../utils'
import { request } from './model'

const intent = z.object({
  cliente: z.string().trim().max(250),
  estado: z.enum(['all', 'issued', 'paid', 'overdue']),
  accion: z.enum(['list', 'total', 'ranking', 'zip']),
  periodo: z.enum(['all', 'month', 'lastMonth', 'quarter', 'lastQuarter', 'year', 'lastYear']),
  mes: z.number().int().min(1).max(12).nullable(),
  anio: z.number().int().min(1900).max(2099).nullable(),
  minimo: z.number().nonnegative().nullable(),
})
export type Intent = z.infer<typeof intent>
type Customer = { name: string; taxId: string }
type Total = { currency: string; count: number; amount: number }
export interface ReportItem {
  id: string; profileId: string; client: Customer; number: string; status: 'paid' | 'issued'
  issueDate: string; dueDate: string; grandTotal: number; currency: string
}
export interface Report {
  items: ReportItem[]
  totals: Total[]
  ranking: (Total & { client: Customer })[]
}

export function dates(query: Intent, now = new Date()) {
  const { periodo, mes, anio } = query
  const year = anio ?? now.getFullYear()
  if (periodo === 'all' && !mes && !anio) return {}
  const length = mes || /month/i.test(periodo) ? 1 : /quarter/i.test(periodo) ? 3 : 12
  const start = mes ? mes - 1 : Math.floor(now.getMonth() / length) * length - (periodo.startsWith('last') ? length : 0)
  return {
    from: getDefaultInvoiceDates(new Date(year, start, 1)).issueDate,
    to: getDefaultInvoiceDates(new Date(year, start + length, 0)).issueDate,
  }
}

export function singleCustomer(items: ReportItem[]) {
  const first = items[0]?.client
  return first && first.name && items.every(({ client }) =>
    first.taxId === client.taxId && first.name === client.name) ? first : null
}

const states = { all: 'Todos los estados', issued: 'Pendientes', paid: 'Cobradas', overdue: 'Vencidas sin cobrar' }

export async function consult(id: string, question: string, signal: AbortSignal) {
  const query = await request(id, 'query', question, intent, signal)
  const { from, to } = dates(query)
  const { estado, cliente, minimo } = query
  const { data } = await apiClient.get<Report>('/reports/invoices', {
    headers: { 'X-Profile-Id': id }, signal,
    params: { from, to, status: estado === 'all' ? undefined : estado, client: cliente || undefined, min: minimo ?? undefined },
  })
  if (data.items.some(item => item.profileId !== id)) throw Error('Perfil incorrecto.')
  const filters = [states[estado], cliente || 'Todos los clientes',
    from && to ? formatDate(from) + ' – ' + formatDate(to) : 'Todas las fechas',
    minimo !== null ? 'Importe superior a ' + minimo.toLocaleString('es-ES') : ''].filter(Boolean).join(' · ')
  return { data, question, filters, query }
}
