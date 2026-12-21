import type { Entry } from '../accounting/model'
import type { ReportItem } from './domain/sales'
import { readBooks } from './accountingTools'
import { readInvoiceReport } from './profileReader'

export type Receivable = ReportItem & { remainingCents: number }

// Keep the document total intact. When accounting is enabled only a single
// matching live sale can establish the balance, including partial payments.
export async function readReceivables(profileId: string, signal: AbortSignal) {
  const { items } = await readInvoiceReport(profileId, signal, { status: 'issued' })
  const books = await readBooks(profileId, signal)
  if ((!books.config && books.config !== null) || (books.config === null && books.entries.length)) {
    throw Error('No se pudo verificar el estado de la contabilidad.')
  }
  const posted = new Set<string>()
  const sales = new Map<string, Entry | null>()
  for (const entry of books.entries) {
    if (entry.reversed) continue
    if (entry.bankId) posted.add(entry.bankId)
    if (entry.kind === 'sale') sales.set(entry.sourceId, sales.has(entry.sourceId) ? null : entry)
  }
  const invoices: Receivable[] = []
  const seen = new Set<string>()
  let excluded = 0
  for (const item of items) {
    if (!item.id || seen.has(item.id)) throw Error('No se pudo identificar cada factura.')
    seen.add(item.id)
    const total = Math.round(item.grandTotal * 100)
    if (item.status !== 'issued' || !Number.isSafeInteger(total) || total <= 0 ||
        item.grandTotal !== total / 100 || !item.client?.name || !item.number || !item.issueDate ||
        !/^[A-Z]{3}$/.test(item.currency)) {
      excluded++
      continue
    }
    let remainingCents = total
    if (books.config) {
      const entry = sales.get(item.id)
      if (!entry || entry.reversed !== false || entry.historicPaid || item.currency !== 'EUR' ||
          entry.date !== item.issueDate || entry.date < books.config.start || entry.number !== item.number.trim() ||
          entry.party !== item.client.name || entry.taxId !== item.client.taxId || entry.total !== total ||
          !Number.isSafeInteger(entry.remaining) || entry.remaining < 0 || entry.remaining > total) {
        excluded++
        continue
      }
      remainingCents = entry.remaining
    }
    if (remainingCents) invoices.push({ ...item, remainingCents })
  }
  return { invoices, posted, excluded }
}
