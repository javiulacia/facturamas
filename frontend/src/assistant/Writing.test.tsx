import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import { formatCurrency } from '../utils'
import type { Invoice, Profile } from '../types'
import InvoiceForm from '../pages/InvoiceForm'
import BudgetForm from '../pages/BudgetForm'
import { AvailabilityContext, setEnabled } from './model'
import type { Bridge } from './native'
import { LineWriting, PaymentReminder } from './Writing'

const profile = { id: 'a'.repeat(24), type: 'company', name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
const invoice = {
  id: 'b'.repeat(24), issueDate: '2026-12-01',
  status: 'issued', number: 'F-2026-009', client: { name: 'Taller Norte', taxId: 'B123' }, profileId: profile.id,
  dueDate: '2026-12-29', currency: 'EUR', grandTotal: 125.5,
} as Invoice
const availability = { status: { available: true }, refresh: vi.fn() }
const adapter = apiClient.defaults.adapter
const sale = { kind: 'sale', sourceId: invoice.id, total: 12550, remaining: 2550, reversed: false,
  date: invoice.issueDate, number: invoice.number, party: invoice.client.name, taxId: invoice.client.taxId }
const books = { revision: 3, config: { start: '2026-01-01' }, pending: null, entries: [sale] }

function readBalances(journal: unknown) {
  vi.spyOn(apiClient, 'get').mockImplementation(async path => ({
    data: path === '/reports/invoices' ? { items: [invoice] } : journal,
  }))
}

function enable(assistant: Bridge) {
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled(profile.id!, true)
}

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  delete window.invoicesDesktop
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([InvoiceForm, BudgetForm])('propone la descripción y espera confirmación en %s', async Form => {
  const assistant = vi.fn(async () => ({ text: 'Mantenimiento de 3 equipos.' }))
  enable(assistant)
  const writes = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') writes()
    return { data: [], status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter><AvailabilityContext.Provider value={availability}>
    <Form activeProfile={profile} mode="create" settings={profile} />
  </AvailabilityContext.Provider></MemoryRouter>)
  const line = screen.getByPlaceholderText('Descripción') as HTMLInputElement
  const original = 'mantenimiento 3 equipos'
  fireEvent.change(line, { target: { value: original } })
  fireEvent.click(screen.getByText('Mejorar descripción'))
  await screen.findByText('Aplicar cambio')
  expect(assistant).toHaveBeenCalledWith(profile.id, expect.any(String), 'rewrite', original)
  expect(line.value).toBe(original)
  fireEvent.click(screen.getByText('Descartar'))
  expect(line.value).toBe(original)
  fireEvent.click(screen.getByText('Mejorar descripción'))
  fireEvent.click(await screen.findByText('Aplicar cambio'))
  expect(line.value).toBe('Mantenimiento de 3 equipos.')
  expect(writes).not.toHaveBeenCalled()
})

it('descarta cambios de cifras y cancela la tarea al editar la línea', async () => {
  const assistant = vi.fn<Bridge>().mockResolvedValue({}).mockResolvedValueOnce({ text: 'Servicio de 7 horas.' })
    .mockImplementationOnce(() => new Promise(() => {}))
  enable(assistant)
  const apply = vi.fn()
  const renderLine = (description: string) => <AvailabilityContext.Provider value={availability}>
    <LineWriting profileId={profile.id} description={description} apply={apply} />
  </AvailabilityContext.Provider>
  const view = render(renderLine('Servicio de 2 horas.'))
  fireEvent.click(screen.getByText('Mejorar descripción'))
  await screen.findByRole('alert')
  expect(screen.queryByText('Aplicar cambio')).toBeNull()
  fireEvent.click(screen.getByText('Mejorar descripción'))
  view.rerender(renderLine('Servicio corregido'))
  expect(assistant).toHaveBeenLastCalledWith(profile.id, assistant.mock.calls[1][1], 'cancel', '')
  expect(apply).not.toHaveBeenCalled()
})

it('monta los datos de cobro en local y solo copia por acción expresa', async () => {
  readBalances({ revision: 0, config: null, pending: null, entries: null })
  const assistant = vi.fn(async () => ({ text: 'Si ya ha realizado el pago, puede ignorar este aviso.' }))
  enable(assistant)
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  render(<AvailabilityContext.Provider value={availability}>
    <PaymentReminder profileId={profile.id} invoice={invoice} />
  </AvailabilityContext.Provider>)
  fireEvent.click(screen.getByText('Redactar recordatorio de cobro'))
  const message = (await screen.findByRole('textbox') as HTMLTextAreaElement).value
  expect(assistant).toHaveBeenCalledWith(profile.id, expect.any(String), 'reminder', 'Cortesía')
  for (const part of ['Taller Norte', 'F-2026-009', formatCurrency(125.5), '29/12/2026']) expect(message).toContain(part)
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Copiar borrador'))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(message))
  fireEvent.click(screen.getByText('Descartar'))
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('redacta solo el saldo restante y descarta el mensaje si se cobra antes de copiar', async () => {
  const assistant = vi.fn(async () => ({ text: 'Si ya ha realizado el pago, puede ignorar este aviso.' }))
  enable(assistant)
  const journal = { ...books, entries: [{ ...sale }] }
  readBalances(journal)
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  render(<AvailabilityContext.Provider value={availability}>
    <PaymentReminder profileId={profile.id} invoice={invoice} />
  </AvailabilityContext.Provider>)
  fireEvent.click(screen.getByText('Redactar recordatorio de cobro'))
  const message = (await screen.findByRole('textbox') as HTMLTextAreaElement).value
  expect(message).toContain(formatCurrency(25.50))
  expect(message).not.toContain(formatCurrency(125.50))
  expect(assistant).toHaveBeenCalledWith(profile.id, expect.any(String), 'reminder', 'Cortesía')
  journal.entries[0].remaining = 0
  fireEvent.click(screen.getByText('Copiar borrador'))
  await screen.findByRole('alert')
  expect(writeText).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it.each([null, { ...books, entries: [] }, { ...books, entries: [{ ...sale, remaining: 0 }] },
  { ...books, entries: [{ ...sale, party: 'Otro' }] }])('evita reclamar un saldo sin verificar', async journal => {
  const assistant = vi.fn()
  enable(assistant)
  readBalances(journal)
  render(<AvailabilityContext.Provider value={availability}>
    <PaymentReminder profileId={profile.id} invoice={invoice} />
  </AvailabilityContext.Provider>)
  fireEvent.click(screen.getByText('Redactar recordatorio de cobro'))
  await screen.findByRole('alert')
  expect(assistant).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('oculta el recordatorio en facturas pagadas, perfiles ajenos o desactivados', () => {
  const assistant = vi.fn()
  enable(assistant)
  render(<AvailabilityContext.Provider value={availability}>
    <PaymentReminder profileId={profile.id} invoice={{ ...invoice, status: 'paid' }} />
    <PaymentReminder profileId={profile.id} invoice={{ ...invoice, profileId: 'other' }} />
    <PaymentReminder profileId="other" invoice={{ ...invoice, profileId: 'other' }} />
  </AvailabilityContext.Provider>)
  expect(screen.queryByRole('button')).toBeNull()
  expect(assistant).not.toHaveBeenCalled()
})
