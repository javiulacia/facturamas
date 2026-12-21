import { expect, test } from 'vitest'
import { dates, singleCustomer, type Intent, type ReportItem } from './reports'

test('calendar periods cross year and leap day boundaries', () => {
  const now = new Date(2026, 0, 3)
  const range = (periodo: Intent['periodo']) => dates({ periodo } as Intent, now)
  expect(range('lastQuarter')).toEqual({ from: '2025-10-01', to: '2025-12-31' })
  expect(range('month')).toEqual({ from: '2026-01-01', to: '2026-01-31' })
  expect(range('lastYear')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  expect(dates({ periodo: 'all', mes: 2, anio: 2024 } as Intent, now).to).toBe('2024-02-29')
  expect(range('all')).toEqual({})
})

test('ZIP requires a single customer in the result', () => {
  const item = (taxId: string) => ({ client: { name: 'Taller', taxId } } as ReportItem)
  expect(singleCustomer([])).toBeNull()
  expect(singleCustomer([item('A'), item('B')])).toBeNull()
  expect(singleCustomer([item('A'), item('A')])?.taxId).toBe('A')
})

test('named quarters, month ranges, elapsed periods and previous-year months use local calendar dates', () => {
  const now = new Date(2026, 11, 21)
  const span = (parts: Partial<Intent>) => dates({ periodo: 'all', ...parts } as Intent, now)
  expect(span({ trimestre: 4, anio: 2025 })).toEqual({ from: '2025-10-01', to: '2025-12-31' })
  expect(span({ mes: 2, hastaMes: 4, anio: 2024 })).toEqual({ from: '2024-02-01', to: '2024-04-30' })
  expect(span({ mes: 11, periodo: 'lastYear' })).toEqual({ from: '2025-11-01', to: '2025-11-30' })
  expect(span({ periodo: 'yearToDate' })).toEqual({ from: '2026-01-01', to: '2026-12-21' })
  expect(span({ periodo: 'quarterToDate' })).toEqual({ from: '2026-10-01', to: '2026-12-21' })
  expect(span({ periodo: 'monthToDate' })).toEqual({ from: '2026-12-01', to: '2026-12-21' })
})
