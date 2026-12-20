import { statements } from '../accounting/annual'
import { isPurchase, outstanding, rangeFor, sum, type Snapshot } from '../accounting/model'
import { inRange, manualVAT, quarterStatus } from '../accounting/reportData'
import type { Invoice } from '../types'
import { cents, currencyOf, documentDay } from './dashboardForecast'

export type Receivable = { id: string; to: string; name: string; number: string; due: string; amount: number }

function commercialSales(invoices: Invoice[], currency: string, fallback: string) {
  return invoices.filter(i => (i.status === 'issued' || i.status === 'paid') && currencyOf(i.currency, fallback) === currency)
}

// Document totals use currency units. Journal entries and all dashboard metrics use cents.
export function quarterMetrics(invoices: Invoice[], books: Snapshot | null, period: string, currency: string, fallback: string) {
  const dates = rangeFor(period)
  const issued = commercialSales(invoices, currency, fallback).filter(i => inRange(documentDay(i.issueDate), dates))
  const sales = {
    count: issued.length,
    base: sum(issued, i => cents(i.subtotal)),
    vat: sum(issued, i => cents(i.vatAmount)),
    withholding: sum(issued, i => cents(i.withholdingAmount)),
    total: sum(issued, i => cents(i.grandTotal)),
  }
  if (!books?.config || currency !== 'EUR' || dates.to < books.config.start) {
    // Unposted expenses are not evidence of deductible VAT or of a payment.
    const expenses = books?.items.filter(s => s.kind === 'expense' && currencyOf(s.currency, '') === currency && inRange(s.date, dates)) ?? []
    const valid = expenses.filter(s => !s.issue)
    return {
      sales, ledger: null,
      expenses: { count: valid.length, total: sum(valid, e => e.total), invalid: expenses.length - valid.length },
    }
  }

  const { income, expense, result } = statements(books, dates)
  const { input, output, assessed, pending, differs, settled, items } = quarterStatus(books, period)
  const manual = manualVAT(books)
  const partialStart = books.config.start > dates.from ? books.config.start : ''
  const empty = !items.length && pending.length > 0
  return {
    sales, expenses: null,
    ledger: {
      income, expense, result, input, output, assessed,
      difference: manual || differs || empty ? null : output - input,
      closed: books.closed.includes(period), settled: !!settled, manual, differs, partialStart,
      pending: pending.length, empty,
    },
  }
}

// Current open documents span all periods. Historic payments awaiting proof must
// be reviewed separately so they do not appear in the collection queue.
export function openBalances(invoices: Invoice[], books: Snapshot, currency: string, fallback: string, today: string) {
  const sales = commercialSales(invoices, currency, fallback)
  const ledger = !!books.config && currency === 'EUR'
  const receivables: Receivable[] = []
  let historic = 0
  const unpaid = ledger ? books.entries.filter(outstanding) : []
  if (ledger) {
    const byId = new Map(sales.map(invoice => [invoice.id, invoice]))
    for (const entry of unpaid) {
      if (entry.historicPaid) { historic++; continue }
      if (entry.kind !== 'sale') continue
      const invoice = byId.get(entry.sourceId)
      receivables.push({
        id: entry.id, to: '/settlements/' + entry.id, name: entry.party, number: entry.number,
        due: documentDay(invoice?.dueDate), amount: entry.remaining,
      })
    }
  } else {
    for (const invoice of sales) {
      const amount = cents(invoice.grandTotal)
      if (invoice.status === 'paid' || amount <= 0 || !invoice.id) continue
      receivables.push({
        id: invoice.id, to: '/invoices/' + invoice.id, name: invoice.client.name, number: invoice.number || '',
        due: documentDay(invoice.dueDate), amount,
      })
    }
  }
  receivables.sort((a, b) => (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31') || a.number.localeCompare(b.number))
  const overdue = receivables.filter(r => r.due && r.due < today)
  const week = new Date(today)
  week.setUTCDate(week.getUTCDate() + 7)
  const nextWeek = week.toISOString().slice(0, 10)
  const soon = receivables.filter(r => r.due >= today && r.due < nextWeek)
  const payable = unpaid.filter(e => isPurchase(e) && !e.historicPaid)
  return {
    receivables, ledger, historic,
    total: sum(receivables, r => r.amount),
    overdue: { rows: overdue, count: overdue.length, total: sum(overdue, r => r.amount) },
    soon: { rows: soon, count: soon.length, total: sum(soon, r => r.amount) },
    payable: { count: payable.length, total: sum(payable, e => e.remaining) },
    pending: books.pending.length,
  }
}
