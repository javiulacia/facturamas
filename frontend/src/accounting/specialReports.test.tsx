import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { AnnualReports } from './AnnualReports'
import { Books } from './books'
import { Quarters, quarterStatus } from './Quarters'
import { statements, vatReport } from './annual'
import { asSnapshot, rangeFor, today, type Config, type Entry, type Special } from './model'
import { csv, specialDetail, taxes } from './reportData'

const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.restoreAllMocks()
})
const config: Config = { activity: 'Prueba', plan: 'pgc', regime: 'normal', bank: '572', yearStart: 1, start: '2025-01-01', auto: false }
const sample = (mode: Special['mode'], total: number, deductible: number, values: [string, number][]): Entry => ({
  id: mode, date: '2026-03-19', kind: 'purchase', period: '2026-Q1', total, special: { mode, reference: 'Documento ' + mode },
  lines: values.map(([account, n]) => ({ account, debit: Math.max(n, 0), credit: Math.max(-n, 0), label: '' })),
  taxes: [{ base: 10000, rate: 21, vat: 2100, deductible, withholding: 0 }],
} as Entry)
const data = (...entries: Entry[]) => asSnapshot({ config, entries, revision: 1, items: [], pending: [], clients: [], suppliers: [], closed: [],
  accounts: { '472': 'Soportado', '477': 'Repercutido', '600': 'Compras', '410': 'Acreedor' } })
const dates = rangeFor('2026-Q1')

it.each(['eu', 'reverseCharge'] as const)('cuadra autorrepercusión de %s con 477 sin crear ingresos ni duplicar el documento', mode => {
  const purchase = sample(mode, 10000, 2000, [['600', 10100], ['410', -10000], ['472', 2000], ['477', -2100]])
  const snapshot = data(purchase)
  const { sales, purchases } = taxes(snapshot, dates)
  expect(sales).toHaveLength(0)
  expect(purchases).toHaveLength(1)
  expect(quarterStatus(snapshot, '2026-Q1')).toMatchObject({ output: 2100, assessed: 2100, input: 2000, differs: false })
  expect(statements(snapshot, dates)).toMatchObject({ income: 0, expense: 10100 })
  const reversed: Entry = { ...purchase, date: '2026-04-04', id: 'undo', kind: 'reverse', reverses: purchase.id, total: -10000,
    lines: purchase.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })),
    taxes: [{ ...purchase.taxes[0], base: -10000, vat: -2100, deductible: -2000 }] }
  expect(vatReport(data(purchase, reversed), rangeFor('2026-Q2'))).toMatchObject({ output: -2100, input: -2000 })
  expect(vatReport(data(purchase, reversed), rangeFor('2026'))).toMatchObject({ output: 0, input: 0 })
})

it('mantiene la base del DUA fuera del gasto y distingue recargo de prorrata', () => {
  const dua = sample('import', 2100, 2100, [['410', -2100], ['472', 2100]])
  const surcharge = sample('surcharge', 12620, 0, [['600', 12620], ['410', -12620]])
  surcharge.special = { mode: 'surcharge', reference: 'Recargo', surcharge: 520, surchargeRate: 5.2 }
  const prorata = sample('prorata', 12100, 1050, [['600', 11050], ['472', 1050], ['410', -12100]])
  const snapshot = data(dua, surcharge, prorata)
  expect(statements(snapshot, dates).expense).toBe(23670)
  const vat = vatReport(snapshot, dates)
  expect(vat.table.rows).toHaveLength(3)
  expect(vat.input).toBe(3150)
  expect(vat.output).toBe(0)
  expect(csv(vat.table)).toContain('5,20')
  expect(quarterStatus(snapshot, '2026-Q1').differs).toBe(false)
})

it('conserva el signo y precisión de los importes originales en divisa', () => {
  const special: Special = { mode: 'currency', reference: 'Doc', currency: 'USD', exchange: '0.92413875', foreignCents: -1234 }
  expect(specialDetail(special)).toBe('-12,34 USD × 0,92413875 EUR/USD')
})

function open(settings: Partial<Config>) {
  const e = sample('eu', 10000, 2100, [['600', 10000], ['410', -10000], ['472', 2100], ['477', -2100]])
  const profile = { id: 'abc', name: 'Piloto', type: 'self_employed' } as Profile
  const snapshot = { ...data({ ...e, date: today() }), config: { ...config, ...settings } }
  const write = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method === 'post') write()
    return { data: snapshot, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter><Books profile={profile} title="Piloto" setup={false}>
    <AnnualReports /><Quarters />
  </Books></MemoryRouter>)
  return write
}

it.each([{ vatReview: true }, { regime: 'objective' as const }])('bloquea liquidación y cierre por revisión de IVA %o', async settings => {
  const write = open(settings)
  const close = await screen.findByText('Cerrar trimestre')
  const settle = screen.getByText('Registrar liquidación del IVA')
  expect(close).toHaveProperty('disabled', true)
  expect(settle).toHaveProperty('disabled', true)
  fireEvent.click(settle)
  fireEvent.click(close)
  expect(write).not.toHaveBeenCalled()
  expect(screen.getByText('Simular criterio de caja').getAttribute('href')).toBe('/cash-vat')
  if ('regime' in settings) {
    expect(screen.queryByText('130')).toBeNull()
    expect(screen.getByText('Módulos').getAttribute('href')).toBe('/modules')
  } else expect(screen.getByText('130')).toBeTruthy()
})
