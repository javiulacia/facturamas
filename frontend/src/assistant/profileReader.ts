import { apiClient } from '../services/api'
import type { Snapshot } from '../accounting/model'
import type { Budget, Client, Contact, Invoice, InvoiceSchedule } from '../types'
import type { Intent, Report } from './domain/sales'
import type { BankMovement } from './bankAnalysis'

interface Lists {
  '/clients': Client
  '/contacts': Contact
  '/invoices': Invoice
  '/reports/history': { profileId: string; status?: string }
  '/budgets': Budget
  '/invoice-schedules': InvoiceSchedule
}
interface FinanceLists {
  '/expenses': {
    profileId?: string; expenseDate?: string; vendor?: string; invoiceNumber?: string
    category?: string; taxId?: string; amount?: number; currency: string
  }
  '/bank-movements': BankMovement & { type?: string }
}
type Filters = {
  from?: string; to?: string; status?: Exclude<Intent['estado'], 'all'>
  client?: string; min?: number; metric?: Intent['metrica']
}

// Explicit GETs only. The normal list helpers may issue overdue invoices.
// Never fall back to a global/default profile or deliver a cancelled read.
async function get<T>(profileId: string, path: keyof Lists | keyof FinanceLists | '/reports/invoices' | '/accounting',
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
    if (path === '/invoices' || path === '/reports/history') throw Error('Falta el listado de facturas del perfil.')
    return []
  }
  verify(rows, profileId, path === '/invoices')
  return rows
}

export async function readFinance<K extends keyof FinanceLists>(profileId: string, path: K, signal: AbortSignal) {
  const data = await get<{ rows: FinanceLists[K][] | null }>(profileId, path, signal)
  const rows = data.rows === null ? [] : data.rows
  verify(rows, profileId)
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
