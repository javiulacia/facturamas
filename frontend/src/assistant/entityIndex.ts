import { confirmedAliases } from './preferences'
import { asSnapshot, eur, isPurchase } from '../accounting/model'
import { currencyOf, documentDay } from '../pages/dashboardForecast'
import { formatDate } from '../utils'
import type { Budget } from '../types'
import type { ReportItem } from './domain/sales'
import { customerEntities, field, indexEntity, type IndexedEntity } from './domain/entitySearch'
import { readFinance, readInvoiceReport, readJournal, readList } from './profileReader'

const join = (...values: unknown[]) => values.map(field).filter(Boolean).join(' · ')
const date = (value?: string | Date) => {
  const day = documentDay(value)
  return day ? formatDate(day) : ''
}

function detailPath(path: string, id?: string, edit = false) {
  return id && /^[a-f0-9]{24}$/.test(id) ? path + '/' + id + (edit ? '/edit' : '') : path
}

function journalPath(path: string, id: string) {
  return field(id) && /^[\w-]+$/.test(id) && id !== 'new' ? path + '/' + id : path
}

const currencies = new Map<string, Intl.NumberFormat>()
function amount(value: number | undefined, currency: string) {
  const code = currencyOf(currency, '')
  if (!code || value == null || !Number.isFinite(value)) return ''
  const formatter = currencies.get(code) ?? new Intl.NumberFormat('es-ES', { style: 'currency', currency: code })
  currencies.set(code, formatter)
  return formatter.format(value)
}

function documentIndex(item: ReportItem | Budget, kind: 'invoices' | 'budgets') {
  const number = field(item.number)
  const issued = date(item.issueDate)
  return indexEntity({
    kind, name: field(item.client?.name) || number,
    detail: join(number, issued, amount(item.grandTotal, item.currency)),
    to: detailPath('/' + kind, item.id),
  }, { code: number, terms: [number, issued], taxId: item.client?.taxId })
}

async function accountingIndex(profileId: string, signal: AbortSignal) {
  const raw = await readJournal(profileId, signal)
  const { suppliers, accounts, entries } = asSnapshot(raw)
  // Older accounting payloads rely on the request header. Reject any
  // explicit scope that conflicts with it, before projecting a single hit.
  for (const row of [raw, ...suppliers, ...entries]) {
    if ('profileId' in row && row.profileId !== profileId) throw Error('Perfil contable incorrecto.')
  }
  const results: IndexedEntity[] = []
  for (const supplier of suppliers) {
    results.push(indexEntity({
      kind: 'suppliers', name: field(supplier.name), detail: join(supplier.taxId, supplier.account), to: '/suppliers',
    }, { taxId: supplier.taxId, code: supplier.account }))
  }
  for (const [code, label] of Object.entries(accounts)) {
    if (!/^\d+$/.test(code)) continue
    results.push(indexEntity({
      kind: 'accounts', name: field(label) || code, detail: code, to: '/ledger/' + code,
    }, { code }))
  }
  for (const entry of entries) {
    const day = date(entry.date)
    const seq = Number.isSafeInteger(entry.seq) ? String(entry.seq) : ''
    const terms = [entry.party, entry.number, day, entry.account, ...entry.lines.map(line => line.account)]
    results.push(indexEntity({
      kind: 'journal', name: field(entry.memo) || field(entry.party) || 'Asiento ' + seq,
      detail: join(seq && 'N.º ' + seq, day, entry.number, entry.party),
      to: journalPath('/journal', entry.id),
    }, { taxId: entry.taxId, code: seq, terms }))
    if (isPurchase(entry)) {
      results.push(indexEntity({
        kind: 'purchases', name: field(entry.party) || field(entry.memo) || field(entry.number),
        detail: join(entry.number, day, eur(entry.total), entry.reversed && 'Anulada'),
        to: journalPath('/purchases', entry.id),
      }, { taxId: entry.taxId, code: entry.number, terms: [entry.memo, ...terms] }))
    }
  }
  return results
}

// Build a short-lived, per-panel projection. Do not retain source payloads,
// attachments, OCR, document notes or API errors in the search state.
export async function loadEntityIndex(profileId: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const sources: [string, Promise<IndexedEntity[]>][] = [
    ['clientes', readList(profileId, '/clients', signal).then(rows => customerEntities(rows, confirmedAliases(profileId, rows)))],
    ['contactos', readList(profileId, '/contacts', signal).then(items => items.map(item =>
      indexEntity({
        kind: 'contacts', name: field(item.name), detail: join(item.company, item.role, item.email),
        to: detailPath('/contacts', item.id, true),
      }, { email: item.email, terms: [field(item.company), field(item.role)] })))],
    ['facturas emitidas', readInvoiceReport(profileId, signal).then(report =>
      report.items.map(item => documentIndex(item, 'invoices')))],
    ['presupuestos', readList(profileId, '/budgets', signal).then(items =>
      items.map(item => documentIndex(item, 'budgets')))],
    ['programaciones', readList(profileId, '/invoice-schedules', signal).then(items => items.map(item =>
      indexEntity({
        kind: 'schedules', name: field(item.name) || field(item.client?.name),
        detail: join(item.client?.name, item.active ? 'Activa' : 'Pausada', item.active && date(item.nextRunDate)),
        to: detailPath('/invoice-schedules', item.id, true),
      }, { taxId: item.client?.taxId, terms: [item.client?.name] })))],
    ['gastos', readFinance(profileId, '/expenses', signal).then(items => items.map(item => {
      const day = date(item.expenseDate)
      return indexEntity({
        kind: 'expenses', name: field(item.vendor) || field(item.invoiceNumber) || 'Gasto',
        detail: join(item.invoiceNumber, item.category, day, amount(item.amount, item.currency)), to: '/expenses',
      }, { taxId: item.taxId, code: item.invoiceNumber, terms: [field(item.category), day] })
    }))],
    ['banco', readFinance(profileId, '/bank-movements', signal).then(items => items.map(item => {
      const day = date(item.date)
      const total = Number.isSafeInteger(item.totalCents) ? item.totalCents! / 100 : undefined
      return indexEntity({
        kind: 'bank', name: field(item.description) || field(item.reference) || field(item.type),
        detail: join(item.reference, day, amount(total, item.currency)), to: '/bank-movements',
      }, { code: item.reference, terms: [field(item.type), field(item.account), day] })
    }))],
    ['contabilidad', accountingIndex(profileId, signal)],
  ]
  const results = await Promise.allSettled(sources.map(([, request]) => request))
  signal.throwIfAborted()
  const missing: string[] = []
  const items = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value
    missing.push(sources[index][0])
    return []
  })
  return { items: items.filter(item => item.entity.name), missing }
}
