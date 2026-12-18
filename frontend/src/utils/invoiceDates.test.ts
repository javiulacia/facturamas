// @vitest-environment node
import { expect, test } from 'vitest'
import { dateInput, getDefaultInvoiceDates } from './index'

test('La emisión y el vencimiento usan el día local al abrir la factura', () => {
  expect(getDefaultInvoiceDates(new Date(2026, 11, 31, 23, 59))).toEqual({
    issueDate: '2026-12-31',
    dueDate: '2026-12-31',
  })
  expect(getDefaultInvoiceDates(new Date(2027, 0, 1, 0, 1))).toEqual({
    issueDate: '2027-01-01',
    dueDate: '2027-01-01',
  })
})

test('las fechas opcionales sin valor no se muestran como el año uno', () => {
  expect(dateInput()).toBe('')
  expect(dateInput('0001-01-01T00:00:00Z')).toBe('')
  expect(dateInput('2026-02-01T00:00:00+01:00')).toBe('2026-02-01')
})
