import { financeTopics, financeFilters, type FinanceQuery } from './domain/finance'
import { today } from '../accounting/model'
import { inRange } from '../accounting/reportData'
import { formatDate } from '../utils'
import { readBooks } from './accountingTools'
import { readInvoiceReport } from './profileReader'
import { readReceivables } from './receivables'
import { annual, balances, concentration, expenseReview, explainEntry, operating, type FinanceReport } from './financeReports'

export { financeTopics, type FinanceQuery, type FinanceTopic } from './domain/finance'
export type { FinanceReport }

// Shared by the panel and chat. Profile and calendar anchor always come from
// the application. Reject additional criteria rather than losing a filter.
export async function getFinanceReport(profileId: string, query: FinanceQuery, signal: AbortSignal): Promise<FinanceReport> {
  signal.throwIfAborted()
  const parsed = financeFilters.safeParse(query)
  const day = today()
  const current = Number(day.slice(0, 4))
  if (!parsed.success || ('year' in parsed.data && (parsed.data.year ?? current) > current)) {
    throw Error('Revisa los filtros. Elige un año entre 1901 y ' + current + ', un plazo de 7, 30 o 90 días o un número de asiento.')
  }
  const q = parsed.data
  const title = financeTopics[q.topic]
  if (q.topic === 'cash' || q.topic === 'risk') {
    const data = await readReceivables(profileId, signal)
    return balances(title, data, day, q.topic === 'cash' ? q.days ?? 30 : undefined)
  }
  if (q.topic === 'entry') return explainEntry(title, await readBooks(profileId, signal), q.sequence)
  const year = q.year ?? current
  const dates = { from: year + '-01-01', to: year === current ? day : year + '-12-31' }
  const period = formatDate(dates.from) + ' – ' + formatDate(dates.to) + '. '
  if (q.topic === 'profit' || q.topic === 'suppliers' || q.topic === 'checks') {
    const books = await readBooks(profileId, signal)
    if (q.topic === 'profit') return operating(title, books, dates, period)
    return expenseReview(title, books, dates, period, q.topic === 'checks')
  }
  const from = q.topic === 'annual' ? (year - 1) + '-01-01' : dates.from
  const { items } = await readInvoiceReport(profileId, signal, { from, to: dates.to })
  const ids = new Set<string>()
  for (const row of items) {
    if (!row.id || ids.has(row.id) || !inRange(row.issueDate, { from, to: dates.to }) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.issueDate) || !Number.isFinite(Date.parse(row.issueDate)) ||
        new Date(row.issueDate).toISOString().slice(0, 10) !== row.issueDate ||
        (row.status !== 'issued' && row.status !== 'paid') || !/^[A-Z]{3}$/.test(row.currency) ||
        !Number.isFinite(row.grandTotal) || Math.round(row.grandTotal * 100) / 100 !== row.grandTotal) {
      throw Error('Hay facturas que no se han podido verificar.')
    }
    ids.add(row.id)
  }
  if (q.topic === 'annual') return annual(title, items, profileId, dates)
  return concentration(title, items.map(row => ({ id: row.id, party: row.client.name, taxId: row.client.taxId,
    total: Math.round(row.grandTotal * 100), currency: row.currency })), period +
    'Facturas de venta por emisión. Cuota sobre el importe final positivo, con IVA y descontando retenciones.', false)
}
