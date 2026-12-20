import { expect, test } from 'vitest'
import type { Budget, Invoice, InvoiceLine, InvoiceSchedule } from '../types'
import { documentDay, forecast, total } from './dashboardForecast'

const client = { name: 'Cliente de prueba', taxId: '', address: '', city: '', postalCode: '', country: '' }
const line: InvoiceLine = {
  description: 'Servicio', quantity: 1, unitPrice: 10, vat: 0, withholding: 0,
  subtotal: 0, vatAmount: 0, withholdingAmount: 0, lineTotal: 0,
}
const invoice: Invoice = {
  client, billingUnit: 'hours', lines: [line], currency: 'EUR', status: 'issued',
  issueDate: '2026-01-01T00:00:00Z', grandTotal: 10,
}
const budget: Budget = { ...invoice, status: 'draft' }
const schedule: InvoiceSchedule = {
  name: 'Mensual', client, lines: [line], currency: 'EUR', status: 'issued', billingUnit: 'hours',
  active: true, startDate: '2026-01-01', interval: 1, frequency: 'monthly', dueDays: 0,
}
const zero = '0001-01-01T00:00:00Z'

test('document dates use the stored UTC day and reject invalid and empty Go dates', () => {
  expect(documentDay('2028-02-29')).toBe('2028-02-29')
  expect(documentDay('2026-01-01T00:00:00Z')).toBe('2026-01-01')
  expect(documentDay('2026-01-01T00:30:00+01:00')).toBe('2025-12-31')
  expect(documentDay(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12-31')
  for (const value of [undefined, '', zero, new Date(zero), '2026-02-29', '2026-04-31T00:00:00Z',
    '2026-12-01T25:00:00Z', '2026-13-01', 'bad', new Date(NaN)]) {
    expect(documentDay(value)).toBe('')
  }
})

test('only issued and paid documents of the year count, with at most five latest in descending order', () => {
  const invoices: Invoice[] = [1, 5, 2, 4, 3, 6].map(day => ({
    ...invoice, issueDate: '2026-12-0' + day, id: String(day), status: day === 6 ? 'paid' : 'issued',
  }))
  const result = forecast([...invoices,
    { ...invoice, status: 'draft' as Invoice['status'], issueDate: '2026-12-31' },
    { ...invoice, issueDate: '2025-12-31T23:59:59Z' }, { ...invoice, issueDate: '2027-01-01' },
    { ...invoice, issueDate: '2026-02-30' },
  ], [], [], 2026, 'EUR', 'EUR', '2026-12-20')
  expect(result.months).toHaveLength(12)
  expect(result.months[11]).toEqual({ label: 'Dic', month: 11, invoiced: 60, scheduled: 0, budgeted: 0 })
  expect(result.latest.map(row => row.id)).toEqual(['6', '5', '4', '3', '2'])
  expect(result.projection).toBe(60)
})

test('open budgets use validity or issue date and converted budgets never double count', () => {
  const result = forecast([invoice], [
    { ...budget, validUntil: zero, convertedAt: zero },
    { ...budget, status: 'sent', validUntil: '2026-04-01', issueDate: '2025-12-01' },
    { ...budget, status: 'accepted', validUntil: '2026-04-30' },
    { ...budget, status: 'rejected' }, { ...budget, status: 'converted' },
    { ...budget, status: 'accepted', convertedInvoiceId: 'inv-1' },
    { ...budget, convertedAt: '2026-03-01' }, { ...budget, validUntil: '2027-01-01' },
  ], [], 2026, 'EUR', 'EUR', '2026-06-01')
  expect(result.months[0].budgeted).toBe(10)
  expect(result.months[3].budgeted).toBe(20)
  expect(result.projection).toBe(40)
})

test('each series uses the profile currency only for missing codes and rounds individual documents', () => {
  const result = forecast([invoice, { ...invoice, currency: ' usd ', grandTotal: 0.125 },
    { ...invoice, currency: '', grandTotal: 0.125 }, { ...invoice, currency: 'USD', grandTotal: -0.125 }],
  [budget, { ...budget, currency: '', grandTotal: 0.1 }],
  [schedule, { ...schedule, currency: 'USD', endDate: '2026-01-01', lines: [{ ...line, unitPrice: 0.2 }] }],
  2026, 'USD', 'USD', '2026-01-01')
  expect(result.latest).toHaveLength(3)
  expect(result.months[0]).toMatchObject({ invoiced: 0.13, budgeted: 0.1, scheduled: 0.2 })
  expect(total(result.months[0])).toBe(0.43)
  expect(result.projection).toBe(0.43)
})

test('weekly schedules use the next run, include today and the last day and skip inactive and past runs', () => {
  const result = forecast([], [], [
    { ...schedule, frequency: 'weekly', interval: 2, nextRunDate: '2026-03-15', endDate: '2026-04-12' },
    { ...schedule, active: false }, { ...schedule, endDate: '2026-03-28' },
    { ...schedule, nextRunDate: '2026-12-31', endDate: zero },
  ], 2026, 'EUR', 'EUR', '2026-03-29')
  expect(result.months[2].scheduled).toBe(10)
  expect(result.months[3].scheduled).toBe(10)
  expect(result.months[11].scheduled).toBe(10)
  expect(result.projection).toBe(30)
  expect(forecast([], [], [schedule], 2026, 'EUR', 'EUR', '2027-01-01').projection).toBe(0)
})

test.each([[2026, '2026-03-03'], [2028, '2028-03-02']] as const)(
  'monthly runs starting on 31 January %i match Go AddDate overflow',
  (year, endDate) => {
    const result = forecast([], [], [
      { ...schedule, startDate: year + '-01-31', nextRunDate: zero, endDate },
    ], year, 'EUR', 'EUR', year + '-01-01')
    expect(result.months.slice(0, 3).map(month => month.scheduled)).toEqual([10, 0, 10])
    expect(result.projection).toBe(20)
  },
)

test('scheduled invoices round each line with taxes, discounts and a single unit per service', () => {
  const result = forecast([], [], [
    { ...schedule, interval: 3, endDate: '2026-04-01', lines: [
      { ...line, quantity: 2, unitPrice: 50, vat: 21, withholding: 15 },
      { ...line, quantity: -1, unitPrice: 0.005 }, { ...line, quantity: -1, unitPrice: 0.005 },
    ] },
    { ...schedule, billingUnit: 'service', endDate: '2026-01-01', lines: [{ ...line, quantity: 5 }] },
  ], 2026, 'EUR', 'EUR', '2026-01-01')
  expect(result.months[0].scheduled).toBe(115.98)
  expect(result.months[3].scheduled).toBe(105.98)
  expect(result.projection).toBe(221.96)
})
