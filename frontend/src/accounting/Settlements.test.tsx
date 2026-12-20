import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Entry, Source } from './model'
import { Settlement, Settlements } from './Settlements'

const books = vi.hoisted(() => ({
  busy: false, change: vi.fn(), submit: vi.fn().mockResolvedValue(true),
  data: { config: { bank: '572' }, entries: [] as Entry[], items: [] as Source[] },
}))
vi.mock('./books', () => ({ useBooks: () => books }))

const bank: Source = {
  id: 'bank', kind: 'bank', number: 'B-10', date: '2026-03-15', total: 25000,
  memo: 'Transferencia', currency: 'EUR', party: '', partyId: '', taxId: '', taxes: [], issue: '', paid: false,
}
const settle: Entry = {
  id: 'payment', kind: 'settle', date: bank.date, total: bank.total, fee: 100, account: '57201',
  memo: 'Cobro del cliente', seq: 4, number: '', allocations: [{ entryId: 'inv', amount: 25100 }],
  sourceId: '', period: '2026-Q1', partyId: '', party: '', taxId: '', lines: [], taxes: [],
  remaining: 0, reversed: false, reverses: '',
}
const invoice: Entry = { ...settle, id: 'inv', kind: 'sale', number: 'F-12', party: 'Cliente ABC', allocations: [] }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  books.data.items = []
  books.data.entries = []
  books.busy = false
})

test.each([25000, -25000])('exige elegir un asiento previo por fecha, banco e importe firmado %d', total => {
  const candidate = { ...settle, total }
  const invalid = [{ account: '570' }, { bankId: 'other' }, { date: '2026-03-14' }, { total: -total },
    { total: total + 1 }, { reversed: true }, { kind: 'bank' as const }]
  books.data.entries = [invoice, candidate, { ...candidate, id: 'second', memo: 'Otra coincidencia', seq: 5 },
    ...invalid.map((patch, i) => ({ ...candidate, ...patch, id: 'ignored' + i }))]
  render(<MemoryRouter><Settlement bank={{ ...bank, total }} /></MemoryRouter>)
  const save = screen.getByRole('button', { name: 'Vincular al asiento' })
  expect(save.matches(':disabled')).toBe(true)
  expect(screen.getAllByRole('radio')).toHaveLength(2)
  fireEvent.click(screen.getByRole('radio', { name: /Otra coincidencia.*F-12.*Cliente ABC/ }))
  fireEvent.click(save)
  expect(books.submit).toHaveBeenCalledTimes(1)
  expect(books.submit).toHaveBeenCalledWith({ kind: 'match', entryId: 'second', bankId: 'bank' }, '/accounting')
})

test('si la coincidencia desaparece al actualizar, impide enviar la selección anterior', () => {
  books.data.entries = [settle]
  const view = render(<MemoryRouter><Settlement bank={bank} /></MemoryRouter>)
  fireEvent.click(screen.getByRole('radio'))
  books.data.entries = [{ ...settle, bankId: 'other' }]
  view.rerender(<MemoryRouter><Settlement bank={bank} /></MemoryRouter>)
  const save = screen.getByRole('button', { name: 'Vincular al asiento' })
  expect(save.matches(':disabled')).toBe(true)
  fireEvent.click(save)
  expect(books.submit).not.toHaveBeenCalled()
})

test('desvincula únicamente asientos vinculados a posteriori y pide motivo y confirmación', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  books.data.items = [bank]
  books.data.entries = [invoice, { ...settle, matched: true, bankId: bank.id },
    { ...settle, id: 'settled-with-bank', bankId: 'other' }, { ...settle, id: 'unlinked', matched: true }]
  render(<MemoryRouter><Settlements /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Vinculados al banco' }))
  expect(screen.getByText('Transferencia')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Desvincular' }))
  const input = screen.getByLabelText('Motivo de la desvinculación')
  const save = screen.getByRole('button', { name: 'Confirmar desvinculación' })
  fireEvent.change(input, { target: { value: '  ' } })
  expect(save.matches(':disabled')).toBe(true)
  fireEvent.change(input, { target: { value: '  Movimiento incorrecto  ' } })
  fireEvent.click(save)
  expect(confirm).toHaveBeenCalledOnce()
  expect(books.submit).not.toHaveBeenCalled()
  fireEvent.click(save)
  await waitFor(() => expect(screen.queryByLabelText('Motivo de la desvinculación')).toBeNull())
  expect(books.submit).toHaveBeenCalledOnce()
  expect(books.submit).toHaveBeenCalledWith({ kind: 'unmatch', entryId: 'payment', memo: 'Movimiento incorrecto' })
})
