import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import InvoiceScheduleForm from '../pages/InvoiceScheduleForm'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { newLine } from '../utils/billing'
import RecurringPlan from './RecurringPlan'
import { isRecurringPlan } from './domain/recurrence'

const profile = { id: 'a'.repeat(24), name: 'Laboratorio ficticio', type: 'company', defaultCurrency: 'EUR' } as Profile
const question = 'Prepara las facturas recurrentes de diciembre de 2026'
const schedule = {
  id: 'b'.repeat(24), profileId: profile.id, name: 'Mantenimiento', active: true,
  client: { id: 'c'.repeat(24), name: 'Estudio Sur', taxId: 'NIF-1', address: 'Calle A', city: 'Madrid' },
  startDate: '2025-01-02T00:00:00Z', nextRunDate: '2026-12-01T00:00:00Z', endDate: '0001-01-01T00:00:00Z',
  currency: 'EUR', frequency: 'weekly', interval: 1, billingUnit: 'hours', dueDays: 15,
  lines: [{ ...newLine(null), description: 'Soporte', unitPrice: 40 }],
}
const adapter = apiClient.defaults.adapter
const originalProfile = apiClient.defaults.headers.common['X-Profile-Id']
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-18T12:00:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  apiClient.defaults.adapter = adapter
  if (originalProfile) apiClient.defaults.headers.common['X-Profile-Id'] = originalProfile
  else delete apiClient.defaults.headers.common['X-Profile-Id']
})

function view(text = question, activeProfile = profile) {
  return <MemoryRouter>
    <Routes>
      <Route path="/" element={<RecurringPlan profile={activeProfile} question={text} />} />
      <Route path="/invoice-schedules/:id/edit" element={<InvoiceScheduleForm activeProfile={activeProfile} />} />
    </Routes>
  </MemoryRouter>
}

const consult = () => fireEvent.click(screen.getByText('Consultar previsión'))

it('distinguishes calendar requests from new schedules and invoice searches', () => {
  expect(isRecurringPlan(question)).toBe(true)
  expect(isRecurringPlan('Prepárame las facturas recurrentes de diciembre')).toBe(true)
  expect(isRecurringPlan('¿Cuándo salen las facturas periódicas del próximo mes?')).toBe(true)
  expect(isRecurringPlan('Prepara una factura recurrente de 40 € para Sur')).toBe(false)
  expect(isRecurringPlan('Ver las facturas emitidas en diciembre')).toBe(false)
})

it('only reads on demand and opens the real review form without generating or saving invoices', async () => {
  apiClient.defaults.headers.common['X-Profile-Id'] = profile.id
  const requests: string[] = []
  const detail = '/invoice-schedules/' + schedule.id
  apiClient.defaults.adapter = async config => {
    requests.push([config.method, config.url, config.headers['X-Profile-Id']].join(' '))
    const data = config.url === '/invoice-schedules' ? [schedule] : config.url === detail ? schedule : [schedule.client]
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(view())
  expect(requests).toEqual([])
  expect(screen.getByDisplayValue('2026-12')).toBeTruthy()
  consult()
  await screen.findByText('5 emisiones previstas')
  const link = screen.getByRole('link', { name: /Estudio Sur · Mantenimiento/ })
  expect(link.textContent).toContain('01/12/2026 · 08/12/2026 · 15/12/2026 · 22/12/2026 · 29/12/2026')
  fireEvent.click(link)
  await screen.findByDisplayValue('Mantenimiento')
  expect(requests.sort()).toEqual(['/clients', '/invoice-schedules', detail].map(url => 'get ' + url + ' ' + profile.id))
})

it('starts at nextRunDate, observes the interval and includes the end instant but skips inactive and ended schedules', async () => {
  const active = { ...schedule, interval: 2, nextRunDate: '2026-11-17', endDate: '2026-12-15' }
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    active, { ...schedule, active: false, id: 'd'.repeat(24) },
    { ...schedule, id: 'e'.repeat(24), nextRunDate: '2026-11-02', endDate: '2026-11-05' },
    { ...schedule, id: 'f'.repeat(24), nextRunDate: '0001-01-01T00:00:00Z', startDate: '2026-12-01' },
  ] })
  render(view('Prepara las facturas recurrentes de diciembre'))
  consult()
  await screen.findByText('2 emisiones previstas')
  expect(screen.getByRole('link').textContent).toContain('01/12/2026 · 15/12/2026')
})

it('uses successive Go AddDate month overflow and resets on a month change', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    { ...schedule, frequency: 'monthly', nextRunDate: '2027-01-31' },
  ] })
  render(view('Prepara las facturas recurrentes de febrero'))
  expect(screen.getByDisplayValue('2027-02')).toBeTruthy()
  consult()
  await screen.findByText('0 emisiones previstas')
  fireEvent.change(screen.getByLabelText('Mes de emisión'), { target: { value: '2027-04' } })
  expect(screen.queryByText('0 emisiones previstas')).toBeNull()
  consult()
  await screen.findByText('03/04/2027')
  fireEvent.click(screen.getByText('Descartar previsión'))
  expect(screen.queryByRole('link')).toBeNull()
})

it('rejects ambiguous months until selected and removes old results on refresh', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: [schedule] }).mockResolvedValueOnce({ data: [] })
  render(view('Prepara las facturas recurrentes de enero y febrero'))
  expect((screen.getByText('Consultar previsión') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Mes de emisión'), { target: { value: '2026-12' } })
  consult()
  await screen.findByRole('link')
  fireEvent.click(screen.getByText('Actualizar previsión'))
  await screen.findByText('0 emisiones previstas')
  expect(screen.queryByRole('link')).toBeNull()
})

it.each([
  { profileId: 'ajeno' }, { id: '../generate-due' }, { interval: 0 },
  { nextRunDate: '2026-11-31' }, { frequency: 'daily' },
])('fails closed for invalid schedule data %o', async changed => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [{ ...schedule, ...changed }] })
  render(view())
  consult()
  await screen.findByRole('alert')
  expect(screen.queryByRole('link')).toBeNull()
})

it('pins the profile header, cancels and invalidates reads after a profile change', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [schedule] })
  const { rerender } = render(view())
  consult()
  expect(get).toHaveBeenCalledWith('/invoice-schedules', {
    headers: { 'X-Profile-Id': profile.id }, signal: expect.any(AbortSignal),
  })
  fireEvent.click(screen.getByText('Cancelar consulta'))
  expect(get.mock.calls[0][1]?.signal?.aborted).toBe(true)
  consult()
  rerender(view(question, { ...profile, id: 'otro' }))
  expect(get.mock.calls[1][1]?.signal?.aborted).toBe(true)
  expect(screen.queryByRole('link')).toBeNull()
})

it('resolves previous months across year boundaries and requests an explicit month for quarters', () => {
  vi.setSystemTime(new Date('2027-01-03T12:00:00Z'))
  const { rerender } = render(view('Muéstrame las facturas programadas del mes pasado'))
  expect(screen.getByDisplayValue('2026-12')).toBeTruthy()
  rerender(view('Prepara las facturas recurrentes del trimestre que viene'))
  expect(screen.getByText('Consultar previsión')).toHaveProperty('disabled', true)
})
