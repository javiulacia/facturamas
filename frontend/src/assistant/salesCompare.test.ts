import { afterEach, expect, test, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Intent } from './domain/sales'
import { compareSales } from './salesCompare'

const profile = 'a'.repeat(24)
const signal = new AbortController().signal
const question = 'Compáralo con el anterior'
const query: Intent = { accion: 'total', metrica: 'vat', estado: 'paid', periodo: 'all', mes: null,
  trimestre: 1, anio: 2026, cliente: 'Taller Norte', minimo: null }

function sales(issueDate: string, amounts: Record<string, number> = {}) {
  const totals = Object.entries(amounts).map(([currency, amount]) => ({ currency, amount, count: 1 }))
  const items = totals.map(({ currency, amount }) => ({
    issueDate, currency, profileId: profile, status: 'paid', vatAmount: amount, grandTotal: 999,
  }))
  return { data: { totals, items, ranking: [] } }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('reads exactly two sales periods with the same profile, filters and VAT metric across New Year', async () => {
  const get = vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce(sales('2026-02-01', { EUR: 90.01, USD: 10 }))
    .mockResolvedValueOnce(sales('2025-11-07', { EUR: 60, USD: 20 }))
  const result = await compareSales(profile, question, signal, { ...query, minimo: 5, moneda: 'EUR' }, 'compare')
  expect(get).toHaveBeenCalledTimes(2)
  for (const [from, to] of [['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31']]) {
    expect(get).toHaveBeenCalledWith('/reports/invoices', {
      headers: { 'X-Profile-Id': profile }, signal,
      params: { client: 'Taller Norte', min: 5, status: 'paid', metric: 'vat', from, to },
    })
  }
  expect(result?.title).toContain('IVA de las ventas')
  expect(result?.detail).toContain('Taller Norte')
  expect(result?.rows.map(row => row.value)).toEqual(['90,01 EUR', '60,00 EUR', '+30,01 EUR · +50,02 %'])
  expect(result?.rows[1]).toMatchObject({ label: '01/10/2025 – 31/12/2025', to: '/invoices' })
})

test('separates currencies and omits percentages for missing, zero or negative references', async () => {
  vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce(sales('2026-01-01', { USD: 12, EUR: 1, GBP: 7 }))
    .mockResolvedValueOnce(sales('2025-10-01', { CHF: 10, USD: -1, EUR: 0 }))
  const result = await compareSales(profile, '¿Qué variación hubo respecto al trimestre anterior?', signal, query)
  expect(result?.rows.filter(row => row.label === 'Diferencia').map(row => row.value)).toEqual([
    '−10,00 CHF · −100,00 %', '+1,00 EUR', '+7,00 GBP', '+13,00 USD',
  ])
})

test.each([
  ['¿Y comparado con el anterior?', { mes: 3, anio: 2024 }, '2024-02-01', '2024-02-29'],
  ['Compara con el año pasado', { anio: 2025 }, '2024-01-01', '2024-12-31'],
  ['Ponlo al lado del trimestre previo', { trimestre: 2, anio: 2025 }, '2025-01-01', '2025-03-31'],
] as const)('uses calendar boundaries for %s', async (text, period, from, to) => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(sales(''))
  const result = await compareSales(profile, text, signal, { ...query, trimestre: undefined, ...period })
  expect(result?.rows).toEqual([])
  expect(result?.detail).toContain('Sin facturas')
  expect(get.mock.calls[1][1]?.params).toMatchObject({ from, to })
})

test('uses the original cut-off day for a partial comparison even after a new year starts', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2027, 0, 1))
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(sales(''))
  const result = await compareSales(profile, question, signal, {
    ...query, periodo: 'yearToDate', trimestre: undefined, anio: null,
    resolved: { profileId: profile, from: '2024-01-01', to: '2024-02-29' },
  })
  expect(result?.detail).toContain('incompleto')
  expect(get.mock.calls[1][1]?.params).toMatchObject({ from: '2023-01-01', to: '2023-02-28' })
})

test('does not broaden incompatible filters or react to unrelated questions', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(sales(''))
  for (const text of ['hola', '¿Y el IVA?', 'del trimestre anterior', 'solo pendientes']) {
    expect(await compareSales(profile, text, signal, query)).toBeNull()
  }
  await expect(compareSales(profile, question, signal, { ...query, trimestre: undefined, anio: null })).rejects.toThrow('Elige')
  await expect(compareSales(profile, 'Compara con el mes anterior', signal, query)).rejects.toThrow('Elige')
  await expect(compareSales(profile, question + ' sin IVA', signal, query)).rejects.toThrow('filtros')
  await expect(compareSales(profile, question, signal, { ...query, resolved: { profileId: 'other' } })).rejects.toThrow('Perfil')
  await expect(compareSales(profile, question, AbortSignal.abort(), query)).rejects.toThrow()
  expect(get).not.toHaveBeenCalled()
})

test('refuses inconsistent totals, invalid rows and failed reads instead of fabricating a baseline', async () => {
  const valid = sales('2026-01-01', { EUR: 1 })
  const invalid = sales('2025-12-31', { EUR: 1 })
  const get = vi.spyOn(apiClient, 'get')
  for (const wrong of [
    { totals: [] }, { items: [] }, { totals: [...invalid.data.totals, ...invalid.data.totals] },
    { totals: [{ currency: 'EUR', amount: 2, count: 1 }] },
    ...[{ profileId: 'other' }, { issueDate: '2026-01-01' }, { vatAmount: NaN }, { vatAmount: 1.001 },
      { currency: 'bad' }].map(patch => ({ items: [{ ...invalid.data.items[0], ...patch }] })),
  ]) {
    get.mockResolvedValueOnce(valid).mockResolvedValueOnce({ data: { ...invalid.data, ...wrong } })
    await expect(compareSales(profile, question, signal, query)).rejects.toThrow()
  }
  get.mockResolvedValueOnce(valid).mockRejectedValueOnce(Error('Sin respuesta'))
  await expect(compareSales(profile, question, signal, query)).rejects.toThrow('Sin respuesta')
})
