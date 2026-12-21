import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { analyzeBank, type BankMovement } from './bankAnalysis'
import BankReview from './BankReview'
import type { Receivable } from './receivables'
import { formatCurrency } from '../utils'

const profileId = 'a'.repeat(24)
const invoice: Receivable = {
  id: 'b'.repeat(24), profileId, status: 'issued', number: 'F-2026-0020', currency: 'EUR',
  issueDate: '2026-03-05', dueDate: '2026-03-31', grandTotal: 65.55,
  client: { name: 'Taller Rápido', taxId: 'B12345674' }, remainingCents: 6555,
}
const inactive = { revision: 0, config: null, pending: null, entries: null }
const entry = { kind: 'sale', sourceId: invoice.id, total: 6555, remaining: 1555, reversed: false,
  date: invoice.issueDate, number: invoice.number, party: invoice.client.name, taxId: invoice.client.taxId }
const active = { revision: 3, config: { start: '2026-01-01' }, pending: null, entries: [entry] }
const movement: BankMovement = {
  id: 'c'.repeat(24), profileId, currency: 'eur', date: '2026-03-06', account: 'Cuenta',
  totalCents: 6555, description: 'TRANSFERENCIA TALLER RAPIDO',
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('matches only positive income against an open invoice, on or after issue with evidence', () => {
  const rows = [
    movement, { ...movement, description: 'abono B12345674' }, { ...movement, totalCents: -6555 },
    { ...movement, totalCents: 6554 }, { ...movement, date: '2026-03-04' }, { ...movement, currency: 'USD' },
    { ...movement, description: 'Ref. F-2026-00200' }, { ...movement, description: 'Transferencia' },
  ]
  const { reviews } = analyzeBank(profileId, rows, [invoice, { ...invoice, status: 'paid' }])
  expect(reviews.map(row => row.candidates.map(c => c.evidence))).toEqual([
    ['Cliente'], ['NIF'], [], [], [], [], [], [],
  ])
})

it('prefers an explicit invoice number and flags customer and movement collisions', () => {
  const other = { ...invoice, id: 'd'.repeat(24), number: 'F-2026-0021' }
  const row = { ...movement, reference: 'Ref. F/2026/0021' }
  const single = analyzeBank(profileId, [row], [invoice, other]).reviews[0]
  expect(single.conflict).toBe(false)
  expect(single.candidates).toEqual([{ invoice: other, evidence: 'Número de factura' }])
  const { reviews } = analyzeBank(profileId, [row, movement], [invoice, other])
  expect(reviews.every(r => r.conflict)).toBe(true)
  expect(reviews[1].warnings).toContain('Varias facturas posibles')
})

it('keeps duplicates in bank totals while isolating profiles, directions and currencies', () => {
  const rows = [
    movement, { ...movement, id: 'd'.repeat(24) }, { ...movement, totalCents: -3000 },
    { ...movement, profileId: 'other' }, { ...movement, currency: 'USD' },
  ]
  const { reviews, summaries } = analyzeBank(profileId, rows, [{ ...invoice, profileId: 'other' }])
  expect(reviews).toHaveLength(4)
  expect(reviews.every(r => !r.candidates.length)).toBe(true)
  expect(reviews.filter(r => r.warnings.includes('Posible duplicado'))).toHaveLength(2)
  expect(summaries).toEqual([
    { currency: 'EUR', income: 13110, outflow: 3000 }, { currency: 'USD', income: 6555, outflow: 0 },
  ])
})

it('requires five non-zero entries in the same direction for the median and guards precision', () => {
  const values = [10, 11, 12, 36, 37, -999, 0, Number.MAX_SAFE_INTEGER]
  const { reviews, excluded } = analyzeBank(profileId, values.map(totalCents => ({ ...movement, totalCents })), [])
  expect(reviews.filter(r => r.warnings.includes('Importe inusual')).map(r => r.cents)).toEqual([37])
  expect(reviews[reviews.length - 1].warnings).toEqual(['Importe cero'])
  expect(excluded).toBe(1)
  const large = { ...movement, totalCents: 2 ** 51 }
  expect(analyzeBank(profileId, [large, large], []).overflow).toBe(true)
})

it('reads the scoped report and books on demand and links to manual review', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { items: [invoice] } })
    .mockResolvedValueOnce({ data: inactive })
  render(<MemoryRouter><BankReview profileId={profileId} rows={[movement]} /></MemoryRouter>)
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Revisar conciliación' }))
  const link = await screen.findByRole('link', { name: invoice.number })
  expect(link.getAttribute('href')).toBe('/invoices/' + invoice.id)
  expect(get).toHaveBeenCalledTimes(2)
  expect(get).toHaveBeenCalledWith('/reports/invoices', {
    headers: { 'X-Profile-Id': profileId }, params: { status: 'issued' }, signal: expect.any(AbortSignal),
  })
  expect(get).toHaveBeenCalledWith('/accounting', {
    headers: { 'X-Profile-Id': profileId }, signal: expect.any(AbortSignal),
  })
})

it('rejects a response from a different profile and permits retry', async () => {
  vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce({ data: { items: [{ ...invoice, profileId: 'other' }] } })
    .mockResolvedValueOnce({ data: { items: [invoice] } })
    .mockResolvedValueOnce({ data: inactive })
  render(<MemoryRouter><BankReview profileId={profileId} rows={[movement]} /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Revisar conciliación' }))
  await screen.findByRole('alert')
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await screen.findByRole('link', { name: invoice.number })
})

it('matches only the remaining balance and skips already posted deposits', async () => {
  const deposit = { ...movement, id: 'deposit', totalCents: 1555 }
  const booked = { ...deposit, id: 'linked', reference: 'Already posted' }
  vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { items: [invoice] } })
    .mockResolvedValueOnce({ data: { ...active, entries: [entry,
      { kind: 'settle', date: deposit.date, reversed: false, bankId: booked.id }] } })
  render(<MemoryRouter><BankReview profileId={profileId} rows={[movement, deposit, booked]} /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Revisar conciliación' }))
  await screen.findByRole('link', { name: invoice.number })
  expect(screen.getByText(/^Pendiente /).textContent).toContain(formatCurrency(15.55))
  expect(screen.getByText('Sugerencias · 1')).toBeTruthy()
})

it.each([[], [entry, entry], [{ ...entry, reversed: true }], [{ ...entry, remaining: 6556 }],
  [{ ...entry, total: 1555 }], [{ ...entry, historicPaid: true }]].map(entries => ({ entries })))(
  'omits unverified balances instead of matching the full invoice', async ({ entries }) => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { items: [invoice] } })
      .mockResolvedValueOnce({ data: { ...active, entries } })
    render(<MemoryRouter><BankReview profileId={profileId} rows={[movement]} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Revisar conciliación' }))
    await screen.findByText(/Facturas excluidas por saldo sin verificar/)
    expect(screen.queryByRole('link')).toBeNull()
  })
