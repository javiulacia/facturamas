import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { formatCurrency as money } from '../utils'
import { getFinanceReport, type FinanceQuery } from './financeSummary'
import FinanceInsights from './FinanceInsights'

const profileId = 'a'.repeat(24)
const invoice = {
  profileId, id: 'b'.repeat(24), number: 'F-100', issueDate: '2026-01-02', dueDate: '2026-02-08', status: 'issued',
  currency: 'EUR', grandTotal: 125.55, client: { name: 'Cliente de prueba', taxId: 'B111' },
}
const sale = {
  id: 'entry', seq: 2, sourceId: invoice.id, kind: 'sale', number: invoice.number, date: invoice.issueDate,
  party: invoice.client.name, taxId: invoice.client.taxId, total: 12555, remaining: 2555, reversed: false,
  lines: [{ account: '430', debit: 12555, credit: 0 }, { account: '705', debit: 0, credit: 12555 }],
}
const spending = {
  ...sale, id: 'purchase', kind: 'expense', seq: 3,
  lines: [{ account: '620', debit: 2555, credit: 0 }, { account: '410', debit: 0, credit: 2555 }],
}
const books = {
  config: { start: '2026-01-01' }, accounts: { '430': 'Cliente', '705': 'Servicios', '620': 'Gasto', '410': 'Acreedor' },
  revision: 3, entries: [sale, spending], pending: null, items: null,
}
const signal = () => new AbortController().signal
const ask = (query: FinanceQuery) => getFinanceReport(profileId, query, signal())
const values = async (q: FinanceQuery) => (await ask(q)).rows.map(r => r.value)

function mock(source: unknown = books, items: unknown[] = [invoice]) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async path => {
    if (path === '/accounting') return { data: source }
    if (path === '/reports/invoices') return { data: { items } }
    throw Error('Lectura inesperada')
  })
}

beforeEach(() => vi.setSystemTime(new Date(2026, 1, 7, 12)))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

it('keeps forecast buckets disjoint and uses the actual remaining cents after partial collections', async () => {
  const get = mock()
  const report = await ask({ topic: 'cash', days: 30 })
  expect(report.forecast).toEqual([{ currency: 'EUR', incoming: 2555 }])
  expect(report.rows.map(r => r.value)).toEqual([money(25.55), money(25.55), money(0), money(0)])
  expect(get).toHaveBeenCalledTimes(2)
  for (const [, config] of get.mock.calls) expect(config?.headers).toEqual({ 'X-Profile-Id': profileId })
})

it('separates overdue amounts from amounts due today and flags unknown balances', async () => {
  const late = { ...invoice, dueDate: '2026-01-07' }
  const today = { ...invoice, id: 'today', dueDate: '2026-02-07', number: 'F-101' }
  mock({ ...books, entries: [sale, { ...sale, sourceId: 'today', number: 'F-101' }] },
    [late, today, { ...invoice, id: 'unknown' }])
  const report = await ask({ topic: 'risk' })
  expect(report.detail).toContain('datos sin verificar · 1')
  expect(report.rows[0].value).toBe(money(25.55))
  expect(report.rows[1].label).toBe('31–60 días')
  expect(report.rows[2].to).toBe('/invoices/' + invoice.id)
  expect(report.rows).toHaveLength(3)
})

it('computes a pre-close operating result, excludes financing and discloses an incomplete period', async () => {
  const finance = { ...spending, id: 'interest', lines: [{ account: '660', debit: 2555, credit: 0 }, spending.lines[1]] }
  mock({ ...books, config: { start: '2026-01-02' }, accounts: { ...books.accounts, '660': 'Intereses' },
    entries: [...books.entries, finance, { ...sale, id: 'close', kind: 'result' }], pending: [{ date: '2026-01-03' }] })
  const r = await ask({ topic: 'profit' })
  expect(r.rows[0].value).toBe(money(100))
  expect(r.detail).toContain('Periodo parcial')
  expect(r.detail).toContain('pendientes de contabilizar · 1')
})

it('groups customers by compact tax ID without merging namesakes or currencies', async () => {
  const get = mock(books, [invoice, { ...invoice, id: 'same', client: { name: 'Nombre antiguo', taxId: 'b-111' } },
    { ...invoice, id: 'other', client: { ...invoice.client, taxId: 'B222' } },
    { ...invoice, id: 'usd', currency: 'USD' }])
  const r = await ask({ topic: 'customers' })
  expect(r.rows.filter(row => row.share !== undefined).map(row => row.share)).toEqual([2 / 3, 1 / 3, 1])
  expect(get).toHaveBeenCalledTimes(1)
})

it('spots possible duplicates and the median outlier without deleting expenses from supplier totals', async () => {
  const items = [100, 100, 120, 130, 361].map((total, index) => ({
    id: String(index), kind: 'expense', party: 'Taller', taxId: 'B1', number: index < 2 ? 'E-1' : 'E-' + index,
    date: '2026-01-08', total, currency: 'EUR',
  }))
  mock({ ...books, items: [...items, { ...items[0], issue: 'Revisar' }] })
  expect(await values({ topic: 'checks' })).toEqual([money(1), money(3.61)])
  const r = await ask({ topic: 'suppliers' })
  expect(r.rows[0].value).toBe(money(8.11))
  expect(r.detail).toContain('excluidos · 1')
})

it('compares matching calendar spans and skips the rest of the prior year', async () => {
  mock(books, [invoice, { ...invoice, id: 'past', issueDate: '2025-02-07', grandTotal: 100 },
    { ...invoice, id: 'after', issueDate: '2025-02-08', grandTotal: 50 }])
  const r = await ask({ topic: 'annual' })
  expect(r.rows[0].value).toBe(money(100))
  expect(r.rows[1].value).toBe(money(125.55))
  expect(r.rows[2].value).toContain(money(25.55))
})

it('explains a verified journal entry and handles a missing number', async () => {
  mock()
  const r = await ask({ topic: 'entry', sequence: 2 })
  expect(r.rows[0].to).toBe('/journal/entry')
  expect(r.rows.slice(1).map(i => i.value)).toEqual(['Debe ' + money(125.55), 'Haber ' + money(125.55)])
  expect(await values({ topic: 'entry', sequence: 4 })).toEqual([])
})

it('rejects unsupported filters, expired jobs, foreign sources and unbalanced books', async () => {
  const get = mock({ ...books, entries: [{ ...sale, lines: sale.lines.slice(0, 1) }] }, [{ ...invoice, profileId: 'other' }])
  for (const query of [{ topic: 'profit', year: 2027 }, { topic: 'risk', year: 2026 },
    { topic: 'cash', days: 31 }, { topic: 'entry', sequence: 0 }, { topic: 'suppliers', client: 'X' }]) {
    await expect(ask(query as FinanceQuery)).rejects.toThrow()
  }
  const controller = new AbortController()
  controller.abort()
  await expect(getFinanceReport(profileId, { topic: 'cash' }, controller.signal)).rejects.toThrow()
  expect(get).not.toHaveBeenCalled()
  await expect(ask({ topic: 'customers' })).rejects.toThrow()
  await expect(ask({ topic: 'entry' })).rejects.toThrow()
})

it('supports an ephemeral cash scenario, switches sources and closes the panel', async () => {
  mock()
  const close = vi.fn()
  render(<MemoryRouter><FinanceInsights profileId={profileId} onClose={close} /></MemoryRouter>)
  fireEvent.click(await screen.findByText('Simular saldo final · EUR'))
  fireEvent.change(screen.getByLabelText('Saldo inicial'), { target: { value: '100' } })
  fireEvent.change(screen.getByLabelText('Pagos previstos'), { target: { value: '20,50' } })
  expect(screen.getByLabelText('Saldo final simulado').textContent).toBe(money(105.05))
  fireEvent.change(screen.getByLabelText('Informe'), { target: { value: 'profit' } })
  await waitFor(() => expect(screen.getByText('Resultado operativo aproximado')).toBeTruthy())
  fireEvent.click(screen.getByLabelText('Cerrar análisis'))
  expect(close).toHaveBeenCalledTimes(1)
})

it('nets original sales and reversals in the same year without subtracting twice', async () => {
  const reverse = { ...sale, id: 'contra', seq: 4, kind: 'reverse', reverses: sale.id, date: '2026-02-01',
    lines: sale.lines.map(l => ({ account: l.account, debit: l.credit, credit: l.debit })) }
  mock({ ...books, entries: [{ ...sale, reversed: true }, spending, reverse] })
  expect(await values({ topic: 'profit' })).toEqual([money(-25.55), 'Sin base positiva', money(0), money(25.55)])
})

it('counts only the reversal when the original sale was in the prior year', async () => {
  const original = { ...sale, reversed: true, date: '2025-11-18' }
  const reverse = { ...sale, id: 'contra', seq: 4, kind: 'reverse', reverses: original.id, date: '2026-02-01',
    lines: sale.lines.map(l => ({ account: l.account, debit: l.credit, credit: l.debit })) }
  mock({ ...books, config: { start: '2025-01-01' }, entries: [original, reverse] })
  expect(await values({ topic: 'profit' })).toEqual([money(-125.55), 'Sin base positiva', money(-125.55), money(0)])
})

it('keeps negative credits in the annual total while reporting concentration on positive sales only', async () => {
  mock(books, [invoice, { ...invoice, id: 'refund', grandTotal: -20.55 }])
  expect((await values({ topic: 'annual' }))[1]).toBe(money(105))
  const concentration = await ask({ topic: 'customers' })
  expect(concentration.rows[0].value).toBe(money(125.55))
  expect(concentration.detail).toContain('no positivos excluidos · 1')
})

it('never adds a settled amount or a future issue, and keeps overdue and inconsistent dates outside the forecast', async () => {
  const invoices = ['2026-02-06', '2026-02-07', '2026-02-13', '2026-02-14', '2026-03-08', '2026-03-09',
    '2026-05-07', '2026-05-08', '2025-12-01', '2026-02-09', '2026-03-01'].map((dueDate, i) => ({
    ...invoice, id: 'doc' + i, number: 'F-' + i, dueDate, issueDate: i === 9 ? '2026-02-08' : invoice.issueDate,
  }))
  const entries = invoices.map((i, index) => ({ ...sale, id: 'entry' + index, sourceId: i.id,
    number: i.number, date: i.issueDate, remaining: index === 10 ? 0 : 100 }))
  mock({ ...books, entries }, invoices)
  const r = await ask({ topic: 'cash', days: 90 })
  expect(r.forecast).toEqual([{ currency: 'EUR', incoming: 600 }])
  expect(r.rows.map(row => row.value)).toEqual([money(6), money(2), money(2), money(2), money(1), money(1)])
  expect((await ask({ topic: 'cash', days: 7 })).forecast?.[0].incoming).toBe(200)
  expect((await ask({ topic: 'cash', days: 30 })).forecast?.[0].incoming).toBe(400)
})

it('rejects repeated IDs rather than double counting expenses, entries or invoice reports', async () => {
  const item = { id: 'expense', kind: 'expense', date: sale.date, currency: 'EUR', total: 130 }
  mock({ ...books, entries: [sale, sale], items: [item, item] }, [invoice, invoice])
  await expect(ask({ topic: 'profit' })).rejects.toThrow()
  await expect(ask({ topic: 'suppliers' })).rejects.toThrow()
  await expect(ask({ topic: 'annual' })).rejects.toThrow()
})

it('avoids a second expense when a receipt has also been posted to the journal', async () => {
  const expense = { id: spending.sourceId, kind: 'expense', date: spending.date, currency: 'EUR', total: 2555,
    party: 'Taller', taxId: 'DEMO' }
  mock({ ...books, entries: [spending], items: [expense] })
  expect((await values({ topic: 'suppliers' }))[0]).toBe(money(25.55))
  expect((await values({ topic: 'profit' }))[0]).toBe(money(-25.55))
})

it('does not present a missing journal as zero margin or infer collections from an expense', async () => {
  mock({ ...books, config: null, entries: [] }, [])
  expect(await values({ topic: 'profit' })).toEqual([])
  expect(await values({ topic: 'cash' })).toEqual([])
})
