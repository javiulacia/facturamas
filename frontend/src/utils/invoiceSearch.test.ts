import { expect, test } from 'vitest'
import type { Invoice } from '../types'
import { searchInvoices } from './invoiceSearch'

function invoice(number: string, name: string, taxId: string) {
  return { id: number, number, client: { name, taxId } } as Invoice
}
const rows = [
  invoice('F-01', 'Clínica Norte', 'B-123'),
  invoice('F-02', 'CLÍNICA NORTE', 'b123'),
  invoice('F-03', 'Clínica Sur', 'B-456'),
]

test('only a customer search offers the ZIP download', () => {
  for (const q of ['', '  ', 'f-02', 'inexistente']) {
    expect(searchInvoices(rows, q, '').choices).toHaveLength(0)
  }
  expect(searchInvoices(rows, 'f-02', '').rows).toEqual([rows[1]])
})

test('partial searches ignore case, extra spaces and accents', () => {
  const result = searchInvoices(rows, '  clinica  NOR ', '')
  expect(result.customer?.count).toBe(2)
  expect(result.rows).toEqual(rows.slice(0, 2))
})

test('choosing a customer narrows both the invoice list and the ZIP', () => {
  const all = searchInvoices(rows, 'clinica', '')
  expect(all.choices).toHaveLength(2)
  expect(all.customer).toBeUndefined()
  expect(searchInvoices(rows, 'clinica', all.choices[1].key).rows).toEqual([rows[2]])
})

test('identical names with different tax IDs are not combined', () => {
  const namesakes = [rows[0], invoice('F-04', 'Clínica Norte', 'B-789')]
  expect(searchInvoices(namesakes, 'Norte', '').customer).toBeUndefined()
})

test('older invoices without IDs are grouped by name only when both tax IDs are missing', () => {
  const old = [invoice('1', 'Amapola', ''), invoice('2', 'AMAPOLA', ''), invoice('3', 'Amapola', 'B123')]
  expect(searchInvoices(old, 'amap', '').choices.map(c => c.count)).toEqual([2, 1])
})
