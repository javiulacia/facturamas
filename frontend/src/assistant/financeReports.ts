import { statements } from '../accounting/annual'
import { entryNames, type Snapshot, type Source } from '../accounting/model'
import { inRange, type Dates } from '../accounting/reportData'
import { formatCurrency, formatDate } from '../utils'
import { identityKey } from './domain/customers'
import type { LookupRow } from './domain/lookup'
import { annualTotals, type ReportItem } from './domain/sales'
import type { readReceivables } from './receivables'

type Row = LookupRow & { share?: number }
export type FinanceReport = {
  title: string; detail: string; rows: Row[]
  forecast?: { currency: string; incoming: number }[]
}

function safe(n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) >= 2 ** 52) throw Error('Importe fuera del rango de precisión.')
  return n
}
const money = (n: number, currency = 'EUR') => formatCurrency(safe(n) / 100, currency)
const total = <T>(rows: T[], read: (row: T) => number) => rows.reduce((acc, r) => safe(acc + safe(read(r))), 0)
const percent = (n: number, base: number) => base > 0
  ? (n / base).toLocaleString('es-ES', { style: 'percent', maximumFractionDigits: 1 }) : 'Sin base positiva'
const byCurrency = (rows: { currency: string }[]) => [...new Set(rows.map(r => r.currency))].sort()
const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
const dated = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date
const link = (id: string, path: string) => /^[\w-]+$/.test(id) ? path + '/' + id : path

export function balances(title: string, data: Awaited<ReturnType<typeof readReceivables>>, day: string, days?: number): FinanceReport {
  const invoices = data.invoices.filter(i => dated(i.issueDate) && i.issueDate <= day)
  const excluded = data.excluded + data.invoices.length - invoices.length
  const rows: Row[] = []
  const forecast = []
  const until = plusDays(day, (days ?? 1) - 1)
  let detail = days
    ? 'Del ' + formatDate(day) + ' al ' + formatDate(until) + '. Cobros si se paga al vencimiento. No incluye saldo bancario, pagos ni facturas futuras.'
    : 'A ' + formatDate(day) + '. Señales por antigüedad de la deuda. Un retraso no predice un impago.'
  detail += ' Facturas pendientes y, con los libros activos, saldo del Diario tras cobros parciales.'
  if (excluded) detail += ' Facturas excluidas por fecha de emisión futura o por datos sin verificar · ' + excluded + '.'
  for (const code of byCurrency(invoices)) {
    const all = invoices.filter(i => i.currency === code)
    const known = all.filter(i => dated(i.dueDate) && i.dueDate >= i.issueDate)
    const overdue = known.filter(i => i.dueDate < day).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    const amount = (items: typeof all) => total(items, i => i.remainingCents)
    if (days) {
      const expected = known.filter(i => i.dueDate >= day && i.dueDate <= until)
      const incoming = amount(expected)
      forecast.push({ currency: code, incoming })
      rows.push({ label: code + ' · Cobros previstos en ' + days + ' días', value: money(incoming, code), to: '/invoices' })
      for (const [start, end] of [[0, 6], [7, 29], [30, 89]]) {
        if (start >= days) break
        const range = { from: plusDays(day, start), to: plusDays(day, end) }
        const part = amount(expected.filter(i => inRange(i.dueDate, range)))
        rows.push({ label: formatDate(range.from) + ' – ' + formatDate(range.to), value: money(part, code),
          share: incoming ? part / incoming : 0 })
      }
    }
    const late = amount(overdue)
    rows.push({ label: code + ' · Vencidas (' + overdue.length + ')', value: money(late, code), to: '/invoices' })
    if (!days) {
      for (const [from, to] of [[1, 30], [31, 60], [61, 90], [91, Infinity]]) {
        const part = amount(overdue.filter(item => {
          const age = (Date.parse(day) - Date.parse(item.dueDate)) / 86400000
          return age >= from && age <= to
        }))
        if (part) rows.push({ label: to === Infinity ? 'Más de 90 días' : from + '–' + to + ' días',
          value: money(part, code), share: part / late })
      }
      for (const i of overdue.slice(0, 5)) rows.push({ label: i.number + ' · ' + i.client.name + ' · ' + formatDate(i.dueDate),
        value: money(i.remainingCents, code), to: link(i.id, '/invoices') })
      if (overdue.length > 5) detail += ' Se muestran las cinco más antiguas de ' + code + '.'
    }
    const unknown = all.filter(i => !dated(i.dueDate) || i.dueDate < i.issueDate)
    if (unknown.length) rows.push({ label: code + ' · Sin vencimiento verificable', value: money(amount(unknown), code) })
  }
  if (!rows.length) detail += ' Sin saldos pendientes verificables.'
  return { title, detail, rows, ...(days ? { forecast } : {}) }
}

export function annual(title: string, items: ReportItem[], profileId: string, dates: Dates): FinanceReport {
  const last = Number(dates.from.slice(0, 4)) - 1
  const prior = { from: last + '-01-01', to: last + dates.to.slice(4) }
  if (!dated(prior.to)) prior.to = last + '-02-28'
  const totals = (range: Dates) => annualTotals(items.filter(i => inRange(i.issueDate, range)), profileId, range.from, range.to)
  const past = totals(prior)
  const current = totals(dates)
  const rows: Row[] = []
  for (const code of [...new Set([...past.keys(), ...current.keys()])].sort()) {
    const before = safe(Number(past.get(code)?.invoiced ?? 0n))
    const after = safe(Number(current.get(code)?.invoiced ?? 0n))
    rows.push({ label: code + ' · Hasta ' + formatDate(prior.to), value: money(before, code) },
      { label: code + ' · Hasta ' + formatDate(dates.to), value: money(after, code) },
      { label: 'Variación ' + code, value: money(after - before, code) + ' · ' + percent(after - before, before) })
  }
  return { title, rows, detail: 'Desde el 1 de enero hasta ' + formatDate(prior.to) + ' y ' + formatDate(dates.to) +
    '. Total final de facturas por emisión, con IVA y descontando retenciones. Se separan las monedas.' +
    (rows.length ? '' : ' Sin facturas en los periodos comparables.') }
}

type Item = Pick<Source, 'id' | 'taxId' | 'party' | 'total' | 'currency'>
const taxKey = (id: string) => id.normalize('NFKC').toUpperCase().replace(/[\s.,\p{Pd}]/gu, '')

export function concentration(title: string, records: Item[], note: string, suppliers: boolean): FinanceReport {
  const rows: Row[] = []
  const valid = records.filter(r => safe(r.total) > 0)
  let detail = note + ' Se agrupa por NIF. Sin NIF, ' +
    (suppliers ? 'se usa el nombre exacto del proveedor.' : 'cada factura se trata por separado.')
  if (records.length > valid.length) detail += ' Importes no positivos excluidos · ' + (records.length - valid.length) + '.'
  for (const code of byCurrency(valid)) {
    const items = valid.filter(i => i.currency === code)
    const groups = new Map<string, { name: string; sum: number }>()
    for (const item of items) {
      const tax = taxKey(item.taxId || '')
      const key = tax ? 'tax-' + tax : suppliers && item.party ? 'name-' + identityKey(item.party) : 'item-' + item.id
      const name = (item.party || 'Sin identificar') + (tax ? ' · ' + tax : ' · Sin NIF')
      const row = groups.get(key) ?? { name, sum: 0 }
      row.sum = safe(row.sum + item.total)
      groups.set(key, row)
    }
    const sorted = [...groups.values()].sort((a, b) => b.sum - a.sum)
    const sum = total(items, item => item.total)
    rows.push({ label: code + ' · ' + items.length + ' documentos', value: money(sum, code),
      to: suppliers ? '/expenses' : '/invoices' })
    if (!suppliers) rows.push({ label: 'Peso de los tres primeros', value: percent(total(sorted.slice(0, 3), r => r.sum), sum) })
    const top = sorted.slice(0, 8)
    if (sorted.length > top.length) top.push({ name: 'Resto', sum: total(sorted.slice(8), i => i.sum) })
    rows.push(...top.map(group => ({ label: group.name, share: group.sum / sum,
      value: money(group.sum, code) + ' · ' + percent(group.sum, sum) })))
  }
  if (!rows.length) detail += ' Sin documentos positivos verificables en el periodo.'
  return { title, rows, detail }
}

export function expenseReview(title: string, books: Snapshot, dates: Dates, period: string, checks: boolean): FinanceReport {
  const rows: Row[] = []
  const expenses = books.items.filter(s => s.kind === 'expense' && (!dated(s.date) || inRange(s.date, dates)))
  const items = expenses.filter(s => !s.issue && dated(s.date) && /^[A-Z]{3}$/.test(s.currency) && Number.isSafeInteger(s.total))
  const ids = new Set<string>()
  for (const item of items) {
    if (!item.id || ids.has(item.id)) throw Error('No se pudo identificar cada gasto del perfil.')
    ids.add(item.id)
  }
  let detail = period + 'Gastos guardados por fecha del documento e importe final. No incluye compras registradas solo en el Diario.'
  if (expenses.length > items.length) detail += ' Sin fecha o con incidencias, excluidos · ' + (expenses.length - items.length) + '.'
  if (!checks) return concentration(title, items, detail + ' Se incluyen todos los justificantes válidos, aunque sean posibles duplicados.', true)
  detail += ' Se comparan proveedor, número, fecha, moneda e importe. Se destacan gastos superiores al triple de la mediana de al menos cinco importes positivos por moneda. Son indicios para revisar.'
  const groups = new Map<string, Source[]>()
  for (const row of items) {
    const supplier = taxKey(row.taxId || '') || identityKey(row.party || '')
    if (!supplier) continue
    const key = JSON.stringify([supplier, identityKey(row.number || ''), row.date, row.currency, row.total])
    const matches = groups.get(key) ?? []
    matches.push(row)
    groups.set(key, matches)
  }
  const alert = (reason: string, s: Source) => rows.push({ label: reason + ' · ' + formatDate(s.date) + ' · ' +
    [s.party, s.number].filter(Boolean).join(' · '), value: money(s.total, s.currency), to: '/expenses' })
  for (const matches of groups.values()) {
    if (matches.length > 1) alert('Posible duplicado ×' + matches.length, matches[0])
  }
  for (const code of byCurrency(items)) {
    const list = items.filter(s => s.currency === code && s.total > 0).sort((a, b) => a.total - b.total)
    if (list.length < 5) continue
    const mid = Math.floor(list.length / 2)
    const median = list.length % 2 ? list[mid].total : (list[mid - 1].total + list[mid].total) / 2
    for (const s of list) if (s.total > median * 3) alert('Importe inusual', s)
  }
  detail += ' Gastos revisados · ' + items.length + '. Avisos · ' + rows.length + '.'
  if (rows.length > 15) detail += ' Se muestran los primeros 15.'
  return { title, rows: rows.slice(0, 15), detail }
}

function checkLines(books: Snapshot, entries: Snapshot['entries']) {
  const seen = new Set<string>()
  for (const e of entries) {
    if (!e.id || seen.has(e.id) || !dated(e.date) || !e.lines.length || e.lines.some(l =>
      !books.accounts[l.account] || l.debit < 0 || l.credit < 0 || (l.debit > 0 && l.credit > 0)) ||
        total(e.lines, l => l.debit) !== total(e.lines, l => l.credit)) {
      throw Error('Revisa las cuentas y el cuadre del Diario.')
    }
    seen.add(e.id)
  }
}

export function operating(title: string, books: Snapshot, dates: Dates, period: string): FinanceReport {
  const rows: Row[] = []
  if (!books.config || books.config.start > dates.to) {
    return { title, rows, detail: period + 'Se necesita contabilidad activa en el periodo para estimar el margen operativo.' }
  }
  if (books.entries.some(e => !dated(e.date))) throw Error('Revisa las fechas del Diario.')
  const entries = books.entries.filter(e => inRange(e.date, dates))
  checkLines(books, entries)
  const { lines } = statements(books, dates)
  const sales = lines.filter(i => /^7[0-5]/.test(i.code))
  const costs = lines.filter(i => /^(?:6[0-5]|68)/.test(i.code) && !i.code.startsWith('630'))
  let detail = period + 'Estimación del Diario en EUR. Ingresos de 70 a 75 menos gastos de 60 a 65 y amortizaciones de 68, excluida la cuenta 630. Margen sobre ingresos positivos.'
  if (books.config.start > dates.from) detail += ' Periodo parcial desde ' + formatDate(books.config.start) + '.'
  const pending = books.pending.filter(s => !dated(s.date) || inRange(s.date, dates))
  if (pending.length) detail += ' Fuentes pendientes de contabilizar · ' + pending.length + '.'
  if (!sales.length && !costs.length) return { title, rows, detail: detail + ' Sin movimientos operativos contabilizados.' }
  const income = total(sales, r => r.amount)
  const expense = total(costs, r => r.amount)
  const result = safe(income - expense)
  rows.push({ label: 'Resultado operativo aproximado', value: money(result), to: '/journal' },
    { label: 'Margen operativo', value: percent(result, income) },
    { label: 'Ingresos operativos', value: money(income) }, { label: 'Gastos operativos', value: money(expense) })
  return { title, rows, detail }
}

export function explainEntry(title: string, books: Snapshot, seq?: number): FinanceReport {
  const rows: Row[] = []
  const selected = seq ?? books.entries.reduce((n, e) => Math.max(n, e.seq), 0)
  const matches = books.entries.filter(e => e.seq === selected)
  if (!books.config || matches.length !== 1) {
    return { title, rows, detail: seq ? 'No aparece un único asiento ' + seq + ' en el Diario.' : 'No hay asientos disponibles.' }
  }
  const e = matches[0]
  checkLines(books, matches)
  const kind = entryNames[e.kind]
  const explanations: Partial<Record<typeof e.kind, string>> = {
    sale: 'Reconoce la factura del cliente. El cobro se registra por separado.',
    purchase: 'Registra la factura del proveedor y su contrapartida.',
    expense: 'Registra un gasto del perfil y su contrapartida.',
    settle: 'Aplica un cobro o pago a los documentos vinculados.',
    vat: 'Compensa las cuotas del periodo de IVA.',
    reverse: 'Compensa los movimientos del asiento original.',
    depreciate: 'Reconoce el gasto por el uso de un activo.',
    result: 'Traslada los ingresos y gastos al resultado del ejercicio.',
  }
  const detail = 'Diario del ' + formatDate(e.date) + '. ' + (explanations[e.kind] ?? 'Movimientos registrados en el Diario.') +
    (e.reversed ? ' El asiento está revertido.' : '') + ' El debe y el haber suman ' + money(total(e.lines, l => l.debit)) + ' cada uno.' +
    (e.lines.length > 20 ? ' Se muestran las primeras 20 líneas.' : '')
  rows.push({ label: 'Asiento ' + selected + ' · ' + kind, value: e.number || e.memo, to: link(e.id, '/journal') })
  for (const line of e.lines.slice(0, 20)) {
    rows.push({ label: line.account + ' · ' + books.accounts[line.account], value: line.debit
      ? 'Debe ' + money(line.debit) : 'Haber ' + money(line.credit), to: link(line.account, '/ledger') })
  }
  return { title, rows, detail }
}
