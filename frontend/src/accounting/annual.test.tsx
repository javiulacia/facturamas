import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { AnnualReports } from './AnnualReports'
import { Books } from './books'
import { comparison, exerciseDates, paymentTaxes, statements, vatReport } from './annual'
import { asSnapshot, rangeFor, type Entry, type Snapshot } from './model'
import { csv } from './reportData'
import { downloadFile } from '../utils/download'

vi.mock('../utils/download', () => ({ downloadFile: vi.fn() }))

const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.restoreAllMocks()
})
const make = (id: string, kind: Entry['kind'], date: string, postings: [string, number][], fields: Partial<Entry> = {}): Entry => ({
  id, kind, date, memo: id, number: '', seq: 1, sourceId: '', period: '', fee: 0, party: '', partyId: '', taxId: '',
  account: '', lines: postings.map(([account, net]) => ({ account, label: id, debit: Math.max(0, net), credit: Math.max(0, -net) })),
  taxes: [], total: 0, remaining: 0, reverses: '', reversed: false, allocations: [], ...fields,
})
const books = (...entries: Entry[]) => asSnapshot({
  entries, revision: 1, config: { start: '2024-01-01', yearStart: 1, activity: 'Servicios' },
} as Snapshot)
const dates = rangeFor('2026')
const payment = make('p1', 'settle', '2026-03-05', [
  ['410', 10000], ['4751', -1500], ['400', 30000], ['4751', -2500], ['572', -36000],
], { reversed: true })
const undo = make('r1', 'reverse', '2026-05-04', [
  ['410', -10000], ['4751', 1500], ['400', -30000], ['4751', 2500], ['572', 36000],
], { reverses: payment.id })
const collected = make('s1', 'settle', '2026-01-05', [['473', 700], ['430', -10000], ['572', 9300]])

it('compara antes de regularizar y usa exclusivamente la apertura del propio ejercicio', () => {
  const snapshot = books(
    make('a', 'sale', '2025-03-15', [['430', 120000], ['705', -120000]]),
    make('b', 'result', '2025-12-31', [['705', 120000], ['129', -120000]]),
    make('c', 'yearClose', '2025-12-31', [['430', -120000], ['129', 120000]]),
    make('d', 'yearOpen', '2026-01-01', [['430', 120000], ['129', -120000]]),
    make('e', 'purchase', '2026-02-10', [['623', 9000], ['410', -9000]]),
    make('f', 'result', '2026-12-31', [['623', -9000], ['129', 9000]]),
    make('g', 'yearClose', '2026-12-31', [['430', -120000], ['410', 9000], ['129', 111000]]),
  )
  const { current, past, table } = comparison(snapshot, 2026, 'Balance')
  expect(past.result).toBe(120000)
  expect(current).toMatchObject({ opening: true, result: -9000, assets: 120000, liabilities: 9000, netEquity: 111000, difference: 0 })
  expect(table.rows.find(r => r[0] === 'Total activo')?.slice(3)).toEqual([120000, 120000, 0])
  expect(comparison(snapshot, 2026, 'Pérdidas y ganancias').table.rows.slice(-1)[0].slice(3)).toEqual([-9000, 120000, -129000])
})

it('respeta ejercicios partidos y mantiene la amortización fiscal al margen del resultado contable', () => {
  const period = exerciseDates(2023, 3)
  expect(period).toEqual({ from: '2023-03-01', to: '2024-02-29' })
  const data = books(
    make('a', 'depreciate', '2024-02-29', [['681', 700], ['281', -700]], { fiscal: 400 }),
    make('b', 'sale', '2024-03-01', [['430', 10000], ['705', -10000]]),
  )
  expect(statements(data, period)).toMatchObject({ result: -700, assets: -700, postedDepreciation: 700, fiscalDepreciation: 400 })
})

it('separa trimestre y año en los modelos de IVA y agrupa por tipo sin mezclar libros', () => {
  const snapshot = books(
    make('s', 'sale', '2026-03-31', [], { taxes: [{ rate: 21, base: 10000, vat: 2100, deductible: 0, withholding: 0 }] }),
    make('p', 'purchase', '2026-04-04', [], { taxes: [{ rate: 21, base: 1000, vat: 210, deductible: 100, withholding: 0 }] }),
  )
  expect(vatReport(snapshot, rangeFor('2026-Q1'))).toMatchObject({ output: 2100, input: 0 })
  const annual = vatReport(snapshot, dates)
  expect(annual.input).toBe(100)
  expect(annual.table.rows).toHaveLength(2)
})

it('clasifica cada pago y su reversión por fecha sin mezclar cobros, asientos manuales o cierres', () => {
  const snapshot = books(payment, undo, collected,
    make('m', 'manual', '2026-03-15', [['4751', 3000], ['572', -3000]]),
    make('c', 'yearClose', '2026-12-31', [['4751', -3000], ['572', 3000]]))
  const first = paymentTaxes(snapshot, rangeFor('2026-Q1'), {})
  expect(first.received).toBe(700)
  expect(first.other).toBe(1)
  expect(first.total('Pendiente')).toBe(4000)
  expect(first.total('111')).toBe(0)
  const choices = { [first.items[0].key]: '111', [first.items[1].key]: '115' } as const
  const second = paymentTaxes(snapshot, rangeFor('2026-Q2'), choices)
  expect(second.total('111')).toBe(-1500)
  expect(second.total('115')).toBe(-2500)
  expect(csv(second.table)).toContain('"115";-25,00')
  expect(paymentTaxes(snapshot, dates, choices).total('111')).toBe(0)
})

function open(company: boolean) {
  const profile = { id: 'profile-A', name: 'Piloto', type: company ? 'company' : 'self_employed' } as Profile
  const data = books(payment, undo, collected)
  apiClient.defaults.adapter = async config => {
    expect(config.method).toBe('get')
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter><Books title="Informes anuales" setup={false} profile={profile}>
    <AnnualReports />
  </Books></MemoryRouter>)
}

it('exporta el reparto manual y lo conserva al cambiar de trimestre en la pestaña', async () => {
  open(true)
  fireEvent.click(await screen.findByText('111 y 115'))
  expect(screen.queryByText('130')).toBeNull()
  expect(screen.getByText('200')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Año natural'), { target: { value: '2026' } })
  fireEvent.change(screen.getByLabelText('Trimestre'), { target: { value: '1' } })
  fireEvent.change(screen.getByLabelText('Modelo del apunte 1'), { target: { value: '115' } })
  fireEvent.click(screen.getByText('CSV de la vista'))
  const [file] = vi.mocked(downloadFile).mock.calls[0]
  expect(await file.text()).toContain('"115";15,00')
  fireEvent.change(screen.getByLabelText('Trimestre'), { target: { value: '2' } })
  expect(screen.getByLabelText('Modelo del apunte 1')).toHaveProperty('value', '115')
})

it('muestra en 130 el acumulado desde enero del autónomo y solo las retenciones de cobros', async () => {
  open(false)
  fireEvent.click(await screen.findByText('130'))
  expect(screen.queryByText('200')).toBeNull()
  fireEvent.change(screen.getByLabelText('Año natural'), { target: { value: '2026' } })
  fireEvent.change(screen.getByLabelText('Trimestre'), { target: { value: '2' } })
  expect(screen.getByText(/01\/01\/2026 – 30\/06\/2026/)).toBeTruthy()
  expect(screen.getByText('7,00 €')).toBeTruthy()
})
