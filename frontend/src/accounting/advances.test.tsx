import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { Books } from './books'
import { SourceReview } from './Review'
import { applicableAdvances, canAdvance } from './advances'
import { asSnapshot, rangeFor, type Entry, type Source } from './model'
import { statements, vatReport } from './annual'

const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
})
const tax = { base: 10000, rate: 21, vat: 2100, deductible: 0, withholding: 0 }
const upfront: Source = {
  id: 'a', kind: 'sale', date: '2026-03-19', taxId: 'DEMO', total: 12100, memo: 'Servicios', paid: false,
  party: 'Cliente', partyId: 'id-1', taxes: [tax], currency: 'EUR', number: 'A-1', issue: '',
}
const final: Source = { ...upfront, id: 'f', number: 'F-1', total: 48400, date: '2026-04-04',
  taxes: [{ ...tax, base: 50000, vat: 10500 }, { ...tax, base: -10000, vat: -2100 }] }
const line = (account: string, value: number) => ({ account, debit: Math.max(value, 0), credit: Math.max(-value, 0), label: '' })
const advance: Entry = {
  ...upfront, kind: 'sale', id: 'posted-a', sourceId: upfront.id, seq: 1, remaining: 0, reversed: false, reverses: '',
  account: '438', period: '2026-Q1', fee: 0, allocations: [], lines: [line('430', 12100), line('438', -10000), line('477', -2100)],
}
const sale: Entry = {
  ...advance, ...final, kind: 'sale', id: 'posted-f', sourceId: final.id, seq: 2, period: '2026-Q2', advanceId: advance.id,
  remaining: 48400, account: '705', lines: [line('430', 48400), line('705', -40000), line('477', -8400), line('438', 10000), line('705', -10000)],
}
const snapshot = asSnapshot({
  config: { start: '2026-01-01', activity: 'Servicios', regime: 'company', plan: 'pgc', bank: '572', yearStart: 1, auto: false },
  accounts: {}, revision: 1, entries: [advance, sale], pending: [], items: [], clients: [], suppliers: [], closed: [],
})

it('solo permite anticipo con un desglose positivo, NIF y sin retención', () => {
  expect(canAdvance(upfront)).toBe(true)
  expect(canAdvance(final)).toBe(false)
  expect(canAdvance({ ...upfront, taxId: ' ' })).toBe(false)
  expect(canAdvance({ ...upfront, taxes: [{ ...tax, withholding: 1 }] })).toBe(false)
})

it('excluye anticipos no cobrados, ya aplicados, posteriores, revertidos, de otro NIF o con una cuota distinta', () => {
  const others = [
    { remaining: 1 }, { appliedBy: 'prev' }, { date: '2026-04-05' }, { reversed: true },
    { taxId: 'OTHER' }, { taxes: [{ ...tax, vat: 2099 }] }, { taxes: [{ ...tax, rate: 10 }] }, { account: '705' },
  ].map(p => ({ ...advance, ...p }))
  expect(applicableAdvances([...others, advance], final)).toEqual([advance])
  const late: Entry = { ...advance, id: 'payment', date: '2026-05-01', kind: 'settle', allocations: [{ entryId: advance.id, amount: 12100 }] }
  expect(applicableAdvances([advance, late], final)).toEqual([])
  expect(applicableAdvances([advance, { ...late, reversed: true }], final)).toEqual([advance])
  expect(applicableAdvances([advance], { ...final, taxes: [final.taxes[0], { ...final.taxes[1], withholding: 1 }] })).toEqual([])
})

it('el anticipo acumula IVA y un pasivo, la final reconoce el ingreso completo solo una vez', () => {
  const q1 = rangeFor('2026-Q1'), q2 = rangeFor('2026-Q2'), year = rangeFor('2026')
  expect(statements(snapshot, q1)).toMatchObject({ income: 0, liabilities: 12100 })
  expect(statements(snapshot, q2).income).toBe(50000)
  expect(statements(snapshot, year)).toMatchObject({ income: 50000, liabilities: 10500, difference: 0 })
  expect(vatReport(snapshot, q1).output).toBe(2100)
  expect(vatReport(snapshot, q2).output).toBe(8400)
  expect(vatReport(snapshot, year).output).toBe(10500)
})

function open(source: Source, auto = false) {
  const profile = { id: 'pilot', name: 'Piloto' } as Profile
  const write = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method === 'post') write(JSON.parse(config.data))
    const data = { ...snapshot, entries: [advance], pending: [source], config: { ...snapshot.config, auto } }
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter initialEntries={['/accounting/' + source.id]}>
    <Books profile={profile} title="Piloto" setup={false}><Routes>
      <Route path="/accounting/:id" element={<SourceReview />} /><Route path="/accounting" element={<p>Guardado</p>} />
    </Routes></Books>
  </MemoryRouter>)
  return write
}
const choose = async (choice: string) => fireEvent.change(await screen.findByLabelText('Tipo de registro'), { target: { value: choice } })

it('registra el anticipo en 438 con la factura de origen', async () => {
  const write = open(upfront)
  await choose('advance')
  fireEvent.click(screen.getByText('Contabilizar anticipo'))
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sale', account: '438', sourceId: 'a' })))
})

it('impide registrar el anticipo con alta automática activa', async () => {
  const write = open(upfront, true)
  await choose('advance')
  expect(screen.getByText('Contabilizar anticipo')).toHaveProperty('disabled', true)
  expect(write).not.toHaveBeenCalled()
})

it('exige seleccionar el anticipo exacto para aplicar la línea negativa', async () => {
  const write = open(final)
  await choose('final')
  const confirm = screen.getByText('Aplicar anticipo y contabilizar')
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.change(screen.getByRole('combobox', { name: /Anticipo cobrado/ }), { target: { value: advance.id } })
  fireEvent.click(confirm)
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sale', account: '705', sourceId: 'f', advanceId: advance.id })))
})
