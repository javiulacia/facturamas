import { apiClient } from '../services/api'
import type { Snapshot } from '../accounting/model'
import type { Budget, Client, Invoice, InvoiceSchedule } from '../types'
import type { Intent, Report } from './domain/sales'

interface Lists {
  '/clients': Client
  '/invoices': Invoice
  '/budgets': Budget
  '/invoice-schedules': InvoiceSchedule
}
type Filters = {
  from?: string; to?: string; status?: Exclude<Intent['estado'], 'all'>
  client?: string; min?: number; metric?: Intent['metrica']
}

// Explicit GETs only. The normal list helpers may issue overdue invoices.
// Never fall back to a global/default profile or deliver a cancelled read.
async function get<T>(profileId: string, path: keyof Lists | '/reports/invoices' | '/accounting',
  signal: AbortSignal, params?: Filters) {
  signal.throwIfAborted()
  if (!/^[a-f0-9]{24}$/.test(profileId)) throw Error('Selecciona un perfil válido.')
  const { data } = await apiClient.get<T>(path, {
    signal, headers: { 'X-Profile-Id': profileId }, ...(params && { params }),
  })
  signal.throwIfAborted()
  return data
}

function verify(rows: { profileId?: string }[], profileId: string, invoices = false) {
  if (!Array.isArray(rows) || rows.some(item => item?.profileId !== profileId)) {
    throw Error(invoices ? 'No se pudieron verificar las facturas del perfil.' : 'No se pudo verificar el perfil de los resultados.')
  }
}

export async function readList<K extends keyof Lists>(profileId: string, path: K, signal: AbortSignal) {
  const rows = await get<Lists[K][] | null>(profileId, path, signal)
  // Some Go lists encode an empty slice as null. Invoices require an array:
  // a missing sales response must never be shown as zero turnover.
  if (rows === null) {
    if (path === '/invoices') throw Error('Falta el listado de facturas del perfil.')
    return []
  }
  verify(rows, profileId, path === '/invoices')
  return rows
}

export async function readInvoiceReport(profileId: string, signal: AbortSignal, params?: Filters) {
  const report = await get<Report>(profileId, '/reports/invoices', signal, params)
  verify(report?.items, profileId, true)
  return report
}

// Journal snapshots do not carry a profile ID per entry. The backend scopes
// this read with the header. Accounting validates the returned structure.
export function readJournal(profileId: string, signal: AbortSignal) {
  return get<Snapshot>(profileId, '/accounting', signal)
}
