import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { ReportItem } from './domain/sales'
import CompareYears from './CompareYears'

const current = new Date().getFullYear()
const profileId = 'a'.repeat(24)
function invoice(year: number, grandTotal: number, status: ReportItem['status'], currency = 'EUR'): ReportItem {
  return {
    profileId, grandTotal, status, currency, id: 'b'.repeat(24), number: 'F-001',
    issueDate: year + '-01-01', dueDate: year + '-02-01', client: { name: 'Taller', taxId: '' },
  }
}
const report = (...items: ReportItem[]) => ({ data: { items, totals: [], ranking: [] } })
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('compares issue-year totals and currently paid amounts independently in each currency', async () => {
  const get = vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce(report(invoice(current - 1, 0.1, 'issued'), invoice(current - 1, 0.2, 'paid')))
    .mockResolvedValueOnce(report(invoice(current, 0.4, 'issued'), invoice(current, 20, 'paid', 'USD')))
  render(<CompareYears profileId={profileId} />)
  expect(screen.getByText(/está en curso/)).toBeTruthy()
  const rows = within(await screen.findByRole('table')).getAllByRole('row').slice(1)
  const amounts = rows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))
  expect(amounts).toEqual([
    ['0,30', '0,40', '+0,10', '+33,33 %'], ['0,20', '0,00', '−0,20', '−100,00 %'],
    ['0,00', '20,00', '+20,00', '—'], ['0,00', '20,00', '+20,00', '—'],
  ])
  expect(get).toHaveBeenCalledTimes(2)
  for (const year of [current - 1, current]) {
    expect(get).toHaveBeenCalledWith('/reports/invoices', {
      headers: { 'X-Profile-Id': profileId }, signal: expect.any(AbortSignal),
      params: { from: year + '-01-01', to: year + '-12-31' },
    })
  }
})

it('allows changing either year without requesting two identical periods', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(report())
  render(<CompareYears profileId={profileId} />)
  await screen.findByText(/Sin facturas/)
  const [base, compared] = screen.getAllByRole('combobox')
  fireEvent.change(compared, { target: { value: current - 1 } })
  expect(screen.getByRole('alert').textContent).toMatch(/distintos/)
  expect(get).toHaveBeenCalledTimes(2)
  fireEvent.change(base, { target: { value: current - 4 } })
  await screen.findByText(/Sin facturas/)
  expect(screen.queryByText(/está en curso/)).toBeNull()
  expect(get).toHaveBeenCalledTimes(4)
  expect(get.mock.calls[2][1]?.params).toMatchObject({ from: (current - 4) + '-01-01' })
})

it('opens the two requested years and explains what the amounts represent', async () => {
  const get = vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce(report(invoice(2021, 106, 'issued')))
    .mockResolvedValueOnce(report(invoice(2024, 121, 'paid')))
  render(<CompareYears profileId={profileId} initial={{ baseYear: 2021, comparedYear: 2024 }} />)
  await screen.findByRole('table')
  expect((screen.getByLabelText('Año de referencia') as HTMLSelectElement).value).toBe('2021')
  expect((screen.getByLabelText('Año a comparar') as HTMLSelectElement).value).toBe('2024')
  expect(get.mock.calls.map(([, options]) => options?.params)).toEqual([
    { from: '2021-01-01', to: '2021-12-31' }, { from: '2024-01-01', to: '2024-12-31' },
  ])
  expect(screen.getByText('Total final')).toBeTruthy()
  expect(screen.getByText(/con IVA y descontando las retenciones/)).toBeTruthy()
  expect(screen.getByText('De ellas, pagadas')).toBeTruthy()
  expect(screen.getByText(/con independencia de la fecha de cobro/)).toBeTruthy()
})

it('rejects another profile and aborts both requests when the view changes or unmounts', async () => {
  const foreign = { ...invoice(current - 1, 800, 'paid'), profileId: 'other' }
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce(report(foreign))
    .mockResolvedValueOnce(report()).mockImplementation(() => new Promise(() => {}))
  const view = render(<CompareYears profileId={profileId} />)
  await screen.findByRole('alert')
  expect(screen.queryByRole('table')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  view.rerender(<CompareYears profileId={'b'.repeat(24)} />)
  expect(get.mock.calls.slice(2, 4).every(([, config]) => config?.signal?.aborted)).toBe(true)
  expect(get).toHaveBeenCalledTimes(6)
  view.unmount()
  expect(get.mock.calls.slice(-2).every(([, config]) => config?.signal?.aborted)).toBe(true)
})
