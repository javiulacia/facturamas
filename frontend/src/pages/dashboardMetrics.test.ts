import { expect, it } from 'vitest'
import type { Config, Entry, Snapshot, Source } from '../accounting/model'
import type { Invoice } from '../types'
import { openBalances, quarterMetrics } from './dashboardMetrics'

const today = '2026-03-30'
const config: Config = { start: '2025-01-01', activity: 'Prueba', plan: 'pgc', regime: 'company', auto: false, bank: '572', yearStart: 1 }
const tax = { base: 10000, rate: 21, vat: 2100, deductible: 0, withholding: 0 }

function entry(kind: Entry['kind'], id: string, values: Partial<Entry> = {}): Entry {
  return {
    kind, id, sourceId: id, date: today, number: id, seq: 1, memo: '', period: '2026-Q1', fee: 0,
    party: 'Prueba', partyId: '', taxId: '', account: '', lines: [], taxes: [], allocations: [],
    total: 12100, remaining: 0, reversed: false, reverses: '', ...values,
  }
}

function lines(amounts: Record<string, number>) {
  return Object.entries(amounts).map(([account, n]) => ({ account, label: '', debit: Math.max(n, 0), credit: Math.max(-n, 0) }))
}

function books(...entries: Entry[]): Snapshot {
  const accounts = Object.fromEntries(entries.flatMap(e => e.lines.map(l => [l.account, l.account])))
  return { revision: 1, config, entries, accounts, pending: [], items: [], clients: [], suppliers: [], closed: [] }
}

function invoice(id: string, values: Partial<Invoice> = {}): Invoice {
  return {
    id, issueDate: today, status: 'issued', currency: 'EUR', billingUnit: 'service', lines: [],
    client: { name: 'Prueba', taxId: '', address: '', city: '', postalCode: '', country: '' },
    subtotal: 100, vatAmount: 21, withholdingAmount: 15, grandTotal: 106, ...values,
  }
}

const expense: Source = {
  kind: 'expense', id: 'gasto', date: today, number: '', party: '', partyId: '', taxId: '', memo: '',
  currency: 'EUR', total: 6050, paid: false, taxes: [], issue: '',
}
const ledger = (data: Snapshot, period = '2026-Q1') => quarterMetrics([], data, period, 'EUR', 'EUR').ledger

it('incluye la autorrepercusión sin crear ingresos y solo resta el IVA deducible', () => {
  const purchase = entry('purchase', 'compra', {
    total: 10000, special: { mode: 'reverseCharge', reference: 'Factura' },
    taxes: [{ ...tax, deductible: 1050 }], lines: lines({ 600: 11050, 472: 1050, 477: -2100, 410: -10000 }),
  })
  expect(ledger(books(purchase))).toMatchObject({
    income: 0, expense: 11050, result: -11050, output: 2100, assessed: 2100, input: 1050, difference: 1050,
  })
})

it('conserva la venta original y aplica la reversión con signo en el trimestre siguiente', () => {
  const sale = entry('sale', 'venta', { reversed: true, taxes: [tax], lines: lines({ 430: 12100, 705: -10000, 477: -2100 }) })
  const reverse = entry('reverse', 'anulación', {
    reverses: sale.id, date: '2026-04-01', period: '2026-Q2', total: -12100,
    taxes: [{ ...tax, base: -10000, vat: -2100 }], lines: lines({ 430: -12100, 705: 10000, 477: 2100 }),
  })
  const data = books(sale, reverse)
  expect(ledger(data)).toMatchObject({ income: 10000, output: 2100, difference: 2100 })
  expect(ledger(data, '2026-Q2')).toMatchObject({ income: -10000, output: -2100, input: 0, difference: -2100 })
})

it('mantiene el resultado operativo al regularizar y cerrar el ejercicio', () => {
  const closing = (kind: Entry['kind'], amounts: Record<string, number>) =>
    entry(kind, kind, { date: '2026-12-31', period: '2026-Q4', lines: lines(amounts) })
  const data = books(
    closing('manual', { 572: 7500, 625: 2500, 705: -10000 }),
    closing('result', { 705: 10000, 625: -2500, 129: -7500 }),
    closing('yearClose', { 129: 7500, 572: -7500 }),
  )
  data.closed = ['2026-Q4']
  expect(ledger(data, '2026-Q4')).toMatchObject({ income: 10000, expense: 2500, result: 7500, closed: true })
})

it.each([{ vatReview: true }, { regime: 'objective' as const }])('omite la diferencia de IVA cuando requiere revisión %o', settings => {
  const data = books(entry('sale', 'venta', { taxes: [tax], lines: lines({ 430: 12100, 705: -10000, 477: -2100 }) }))
  expect(ledger({ ...data, config: { ...config, ...settings } })).toMatchObject({ manual: true, differs: false, difference: null })
})

it('distingue un descuadre del IVA de un trimestre con documentos todavía sin contabilizar', () => {
  const data = books(entry('manual', 'ajuste', { lines: lines({ 472: 100, 410: -100 }) }))
  expect(ledger(data)).toMatchObject({ differs: true, manual: false, difference: null })
  expect(ledger({ ...books(), pending: [expense, { ...expense, id: 'otro', date: '2026-04-01' }] }))
    .toMatchObject({ pending: 1, empty: true, difference: null })
})

it('suma únicamente los saldos vivos de cobros y pagos parciales, separando pagos históricos', () => {
  const data = books(
    entry('sale', 'asiento', { sourceId: 'factura', date: '2025-12-30', remaining: 4012 }),
    entry('sale', 'histórica', { historicPaid: true, remaining: 12100 }),
    entry('sale', 'anulada', { reversed: true, remaining: 12100 }),
    entry('sale', 'cobrada'), entry('purchase', 'recibida', { remaining: 2000 }),
    entry('expense', 'gasto', { remaining: 509 }), entry('purchase', 'pagada'),
  )
  const rows = [invoice('factura', { issueDate: '2025-12-30', dueDate: '2026-03-29' }), invoice('sin asiento')]
  expect(openBalances(rows, data, 'EUR', 'EUR', today)).toMatchObject({
    ledger: true, historic: 1, total: 4012, overdue: { count: 1, total: 4012 }, payable: { count: 2, total: 2509 },
    receivables: [{ id: 'asiento', to: '/settlements/asiento', due: '2026-03-29', amount: 4012 }],
  })
})

it('sin libros solo marca vencidos antes de hoy y cuenta siete días desde hoy incluido', () => {
  const rows = ['2026-04-06', '2026-04-05', today, '2026-03-29', undefined].map((dueDate, i) => invoice(String(i), { dueDate }))
  rows.push(invoice('pagada', { status: 'paid', dueDate: '2026-03-01' }))
  const result = openBalances(rows, { ...books(), config: null }, 'EUR', 'EUR', today)
  expect(result).toMatchObject({ ledger: false, total: 53000, overdue: { count: 1, total: 10600 }, soon: { count: 2, total: 21200 } })
  expect(result.receivables.map(r => r.to)).toEqual(['3', '2', '1', '0', '4'].map(id => '/invoices/' + id))
})

it('separa divisas y conserva las unidades comerciales aunque los libros estén en euros', () => {
  const data = books(entry('sale', 'euro', { remaining: 4000 }))
  const rows = [invoice('euro'), invoice('dólar', { currency: ' usd ' }), invoice('otra', { currency: '', status: 'paid' })]
  expect(quarterMetrics(rows, data, '2026-Q1', 'USD', 'USD')).toMatchObject({
    ledger: null, sales: { count: 2, base: 20000, vat: 4200, withholding: 3000, total: 21200 },
  })
  expect(openBalances(rows, data, 'USD', 'USD', today)).toMatchObject({ ledger: false, total: 10600 })
})

it('sin libros o antes del inicio solo muestra gastos válidos de la misma moneda y trimestre', () => {
  const items = [expense, { ...expense, issue: 'Importe inválido' }, { ...expense, currency: 'USD' }, { ...expense, date: '2025-12-31' }]
  for (const settings of [null, { ...config, start: '2026-04-01' }]) {
    const data = { ...books(), config: settings, items }
    expect(quarterMetrics([], data, '2026-Q1', 'EUR', 'EUR')).toMatchObject({
      ledger: null, expenses: { count: 1, total: 6050, invalid: 1 },
    })
  }
})
