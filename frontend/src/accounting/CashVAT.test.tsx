import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { simulateCashVAT } from './cashCalculation'
import { CashVAT } from './CashVAT'
import type { Entry, Source } from './model'
import { downloadFile } from '../utils/download'

const books = vi.hoisted(() => ({ data: { entries: [] as Entry[], pending: [] as Source[] },
  profile: { id: 'profile-a' }, busy: false, submit: vi.fn() }))
vi.mock('./books', () => ({ useBooks: () => books }))
vi.mock('../utils/download', () => ({ downloadFile: vi.fn() }))

const range = { from: '2025-01-01', to: '2025-12-31' }
function entry(id: string, value: Partial<Entry>): Entry {
  return {
    id, kind: 'sale', date: '2025-01-01', seq: 1, total: 12100, remaining: 0, party: 'Empresa', number: 'F-1',
    memo: '', period: '', fee: 0, partyId: '', taxId: '', account: '', sourceId: '', lines: [], allocations: [],
    taxes: [{ base: 10000, rate: 21, vat: 2100, deductible: 0, withholding: 0 }],
    reverses: '', reversed: false, ...value,
  }
}
function payment(id: string, date: string, amount: number, entryId = 'a') {
  return entry(id, { kind: 'settle', date, allocations: [{ amount, entryId }], fee: 100, taxes: [] })
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

test('aplica importes parciales por documento, sin mezclar comisiones y deduce solo la cuota admitida', () => {
  const b = entry('b', { kind: 'purchase', taxes: [{ base: 10000, rate: 21, vat: 2100, deductible: 1000, withholding: 0 }] })
  const a = entry('a', {})
  const partial = payment('c', '2025-03-31', 6050)
  partial.allocations.push({ amount: 3025, entryId: 'b' })
  const data = { entries: [a, b, partial], pending: [] }
  const r = simulateCashVAT(data, range)
  expect(r.output).toBe(1050)
  expect(r.input).toBe(250)
  expect(r.pending.map(p => p.pendingVAT)).toEqual([1050, 750])
  expect(simulateCashVAT(data, range, 'sale').input).toBe(0)
  expect(simulateCashVAT(data, range, 'both', new Set(['a'])).output).toBe(0)
})

test('redondea el acumulado y reconstruye los pagos anteriores al periodo', () => {
  const data = { entries: [entry('a', { total: 12101, taxes: [{ base: 10000, rate: 21, vat: 2101, deductible: 0, withholding: 0 }] }),
    payment('p', '2025-03-31', 4033), payment('q', '2025-04-30', 4034), payment('r', '2025-06-01', 4034)], pending: [] }
  const full = simulateCashVAT(data, range)
  const first = simulateCashVAT(data, { ...range, to: '2025-03-31' })
  const rest = simulateCashVAT(data, { ...range, from: '2025-04-01' })
  expect(full.output).toBe(2101)
  expect(full.output).toBe(first.output + rest.output)
  expect(first.pending[0].outstanding).toBe(8068)
  expect(rest.pending).toHaveLength(0)
})

test('aplica el límite después de los pagos del 31 de diciembre y no vuelve a devengar al cobrar tarde', () => {
  const data = { entries: [entry('a', {}), payment('part', '2026-12-31', 6050), payment('last', '2027-01-01', 6050)], pending: [] }
  const start = simulateCashVAT(data, range)
  expect(start.output).toBe(0)
  expect(start.pending[0].pendingVAT).toBe(2100)
  const limit = simulateCashVAT(data, { from: '2026-12-31', to: '2026-12-31' })
  expect(limit.rows.map(r => [r.reason, r.vat])).toEqual([['Cobro', 1050], ['Fecha límite', 1050]])
  expect(limit.pending[0].outstanding).toBe(6050)
  expect(limit.pending[0].pendingVAT).toBe(0)
  const late = simulateCashVAT(data, { from: '2027-01-01', to: '2027-02-01' })
  expect(late.rows).toHaveLength(1)
  expect(late.output).toBe(0)
  expect(late.pending).toHaveLength(0)
})

test('incluye una reversión en su fecha y conserva la historia de periodos anteriores', () => {
  const data = { entries: [entry('a', { reversed: true }), payment('part', '2025-02-01', 6050),
    entry('undo', { kind: 'reverse', date: '2025-04-01', reverses: 'part' }),
    entry('cancel', { kind: 'reverse', date: '2027-02-01', reverses: 'a' })], pending: [] }
  expect(simulateCashVAT(data, { ...range, to: '2025-03-31' }).output).toBe(1050)
  expect(simulateCashVAT(data, { ...range, from: '2025-04-01' }).output).toBe(-1050)
  const all = simulateCashVAT(data, { ...range, to: '2027-03-01' })
  expect(all.rows.map(r => r.vat)).toEqual([1050, -1050, 2100, -2100])
  expect(all.pending).toHaveLength(0)
})

test('avisa de importes históricos sin asignar y excluye repartos imposibles', () => {
  const history = { entries: [entry('a', { historicPaid: true })], pending: [] }
  const result = simulateCashVAT(history, range)
  expect(result.output).toBe(0)
  expect(result.alerts[0].to).toBe('/journal/a')
  history.entries.push(payment('p', '2025-02-02', 20000))
  const invalid = simulateCashVAT(history, range)
  expect(invalid.output).toBe(0)
  expect(invalid.pending).toHaveLength(0)
  expect(invalid.alerts[0].text).toMatch(/no cuadran/)
})

test('ofrece revisión y exportación CSV local sin cambiar libros ni liquidaciones', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2025, 6, 1))
  books.data.entries = [entry('a', {}), payment('p', '2025-03-31', 6050)]
  books.data.pending = [{ kind: 'bank', id: 'b', date: '2025-04-01', memo: 'Movimiento' } as Source]
  render(<MemoryRouter><CashVAT /></MemoryRouter>)
  expect(screen.getAllByText('F-1', { selector: 'a[href="/journal/a"]' })).toHaveLength(2)
  expect(screen.getByText(/Pendiente de conciliación/).getAttribute('href')).toBe('/accounting/b')
  const guide = screen.getByText(/guía de la AEAT/)
  expect(guide.getAttribute('target')).toBe('_blank')
  expect(guide.getAttribute('href')).toMatch(/^https:\/\/sede\.agenciatributaria\.gob\.es\//)
  fireEvent.click(screen.getByRole('button', { name: 'Detalle CSV' }))
  expect(downloadFile).toHaveBeenCalledWith(expect.any(Blob), 'Simulacion-IVA-caja-profile-a-2025-01-01-2025-07-01.csv')
  fireEvent.click(screen.getByText('Desmarcar todos'))
  expect(screen.queryByText('Cobro')).toBeNull()
  expect(books.submit).not.toHaveBeenCalled()
})

test('excluye las compras especiales, sus pagos y el vencimiento de IVA', () => {
  const special = { ...entry('special', { kind: 'purchase',
    taxes: [{ base: 10000, rate: 21, vat: 2100, deductible: 2100, withholding: 0 }] }),
    special: { mode: 'eu' as const, reference: 'EU-1' } }
  const data = { entries: [special, payment('p', '2025-01-03', 6050, 'special')], pending: [] }
  const result = simulateCashVAT(data, { ...range, to: '2027-01-01' })
  expect(result.input).toBe(0)
  expect(result.pending).toHaveLength(0)
  expect(result.rows).toHaveLength(0)
  expect(result.alerts[0].to).toBe('/journal/special')
})
