import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import DraftMemory from './DraftMemory'
import type { AssistantDraft } from './domain/documents'

const profile = { id: 'a'.repeat(24), defaultCurrency: 'EUR' } as Profile
const draft: AssistantDraft = {
  cliente: 'Taller Norte', concepto: '', horas: 3, precioHora: null, vencimientoDias: 15,
  prompt: 'A Taller Norte 3 horas a 15 días',
}
const invoice = {
  id: '1'.repeat(24), number: 'F-1', profileId: profile.id, issueDate: '2026-01-03', currency: 'EUR', billingUnit: 'hours',
  status: 'paid', client: { name: 'Taller Norte', taxId: 'NIF-1' },
  lines: [{ description: 'Soporte', quantity: 6, unitPrice: 75 }],
}

function consult() {
  fireEvent.click(screen.getByRole('button', { name: 'Consultar historial' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('only reads on demand, attributes to the latest invoice and reviews without saving', async () => {
  const post = vi.spyOn(apiClient, 'post')
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    invoice, { ...invoice, status: 'issued', id: '2'.repeat(24), number: 'F-2', issueDate: '2026-02-04' },
    { ...invoice, id: '3'.repeat(24), number: 'F-3', currency: 'USD', issueDate: '2026-03-05' },
    { ...invoice, id: '4'.repeat(24), number: 'F-4', client: { name: 'Taller Sur', taxId: 'NIF-2' }, issueDate: '2026-04-04' },
  ] })
  const review = vi.fn()
  render(<DraftMemory profile={profile} draft={draft} onReview={review} />)
  expect(get).not.toHaveBeenCalled()
  consult()
  await screen.findByText(/F-2 · 04\/02\/2026/)
  expect(get).toHaveBeenCalledExactlyOnceWith('/reports/history', {
    headers: { 'X-Profile-Id': profile.id }, signal: expect.any(AbortSignal),
  })
  expect(post).not.toHaveBeenCalled()
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Revisar con Soporte · 75,00\s€\/h/ }))
  expect(review).toHaveBeenCalledWith({ ...draft, sourceTaxId: invoice.client.taxId, concepto: 'Soporte', precioHora: 75 })
  expect(screen.queryByText(/F-2/)).toBeNull()
  expect(JSON.stringify(localStorage)).not.toContain('Soporte')
})

it('allows a manual client lookup and a fixed price from a single service, without copying quantities', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [{ ...invoice, billingUnit: 'service',
    lines: [{ description: 'Renovación', quantity: 1, unitPrice: 620 }],
  }] })
  const review = vi.fn()
  const partial = { ...draft, cliente: '', horas: null, prompt: 'Servicio a precio fijo' }
  render(<DraftMemory profile={profile} draft={partial} onReview={review} />)
  const search = screen.getByRole('textbox')
  fireEvent.change(search, { target: { value: 'norte' } })
  consult()
  fireEvent.click(await screen.findByRole('button', { name: /Taller Norte · Renovación · 620,00\s€ por servicio/ }))
  expect(review).toHaveBeenCalledWith({ ...partial, sourceTaxId: invoice.client.taxId, cliente: 'Taller Norte', concepto: 'Renovación',
    precioHora: 620, precioFijo: true })
})

it('offers only the missing client for unrelated invoice lines', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [invoice] })
  const review = vi.fn()
  const partial = { ...draft, cliente: '', concepto: 'Entrega', precioHora: 15 }
  render(<DraftMemory profile={profile} draft={partial} onReview={review} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Taller Norte' } })
  consult()
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar con Taller Norte' }))
  expect(review).toHaveBeenCalledWith({ ...partial, sourceTaxId: invoice.client.taxId, cliente: 'Taller Norte' })
})

it.each([0, 120])('keeps an explicit price of %i while proposing only a missing concept', async precioHora => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [invoice] })
  const review = vi.fn()
  const partial = { ...draft, precioHora }
  render(<DraftMemory profile={profile} draft={partial} onReview={review} />)
  consult()
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar con Soporte' }))
  expect(review).toHaveBeenCalledWith({ ...partial, sourceTaxId: invoice.client.taxId, concepto: 'Soporte' })
})

it('does not infer an hourly price over an unresolved number in the prompt', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [invoice] })
  const review = vi.fn()
  const partial = { ...draft, prompt: 'Taller Norte 3 horas por 150' }
  render(<DraftMemory profile={profile} draft={partial} onReview={review} />)
  consult()
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar con Soporte' }))
  expect(review).toHaveBeenCalledWith({ ...partial, sourceTaxId: invoice.client.taxId, concepto: 'Soporte' })
})

it.each([
  ['otra moneda', [{ ...invoice, currency: 'USD' }]],
  ['otro concepto', [{ ...invoice, lines: [{ description: 'Diseño', quantity: 1, unitPrice: 70 }] }]],
  ['otra unidad', [{ ...invoice, billingUnit: 'days' }]],
  ['precio fijo cuando hay horas', [{ ...invoice, billingUnit: 'service' }]],
  ['clientes homónimos', [invoice, { ...invoice, client: { ...invoice.client, taxId: 'NIF-2' } }]],
  ['otro perfil', [invoice, { ...invoice, profileId: 'otro' }]],
  ['perfil ausente', [{ ...invoice, profileId: undefined }]],
  ['importe fuera de rango', [{ ...invoice, lines: [{ description: 'Soporte', quantity: 2, unitPrice: 1e10 }] }]],
] as const)('does not offer unsafe matches for %s', async (_label, data) => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data })
  render(<DraftMemory profile={profile} draft={{ ...draft, concepto: 'Soporte' }} onReview={vi.fn()} />)
  consult()
  await screen.findByText(/^No /)
  expect(screen.queryByText(/Revisar con/)).toBeNull()
})

it('cancels a slow read, forgets existing suggestions and resets on profile change', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [invoice] })
  const review = vi.fn()
  const { rerender } = render(<DraftMemory profile={profile} draft={draft} onReview={review} />)
  consult()
  fireEvent.click(screen.getByText('Cancelar consulta'))
  expect(get.mock.calls[0][1]?.signal?.aborted).toBe(true)
  consult()
  await screen.findByText(/Revisar con Soporte/)
  fireEvent.click(screen.getByText('Olvidar sugerencias'))
  expect(screen.queryByText(/Soporte/)).toBeNull()
  consult()
  rerender(<DraftMemory profile={{ ...profile, id: 'otro' }} draft={draft} onReview={review} />)
  expect(get.mock.calls[2][1]?.signal?.aborted).toBe(true)
  expect(screen.queryByText(/Soporte/)).toBeNull()
  expect(review).not.toHaveBeenCalled()
})

it('hides lookup when enough data is given, or the requested currency differs', () => {
  const { rerender } = render(<DraftMemory profile={profile}
    draft={{ ...draft, concepto: 'Diseño', precioHora: 60 }} onReview={vi.fn()} />)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<DraftMemory profile={profile} draft={{ ...draft, prompt: 'Servicio por 35 USD' }} onReview={vi.fn()} />)
  expect(screen.queryByRole('button')).toBeNull()
})

it('ranks by distinct invoices with newest source, separates rates and ignores ineligible rows', async () => {
  const change = (unitPrice: number) => ({ ...invoice.lines[0], unitPrice })
  const later = { ...invoice, id: '2'.repeat(24), number: 'F-2', issueDate: '2026-03-05' }
  const last = { ...invoice, id: '3'.repeat(24), number: 'F-3', issueDate: '2026-04-04', lines: [change(95), change(95), change(95)] }
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    last, later, invoice, invoice, { ...last, id: '4'.repeat(24), number: 'F-4', status: 'draft' },
    { ...last, id: '5'.repeat(24), number: 'F-5', currency: 'USD' }, { ...invoice, id: '6'.repeat(24), number: 'F-6', lines: [change(65)] },
  ] })
  render(<DraftMemory profile={profile} draft={draft} onReview={vi.fn()} />)
  consult()
  await screen.findByText(/2 facturas · Última F-2 · 05\/03\/2026/)
  const choices = screen.getAllByRole('button', { name: /Revisar con/ })
  expect(choices.map(button => button.textContent?.split(' · ')[1].slice(0, 5))).toEqual(['75,00', '95,00', '65,00'])
})

it.each([
  ['missing NIF', { ...invoice, client: { ...invoice.client, taxId: '' } }],
  ['different NIF', { ...invoice, client: { ...invoice.client, taxId: 'DEMO' } }],
  ['another issuer', { ...invoice, emitter: { profileId: 'b'.repeat(24) } }],
])('never falls back to the same name for a selected customer with %s', async (_title, row) => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [row] })
  render(<DraftMemory profile={profile} draft={{ ...draft, sourceTaxId: 'NIF-1' }} onReview={vi.fn()} />)
  consult()
  await screen.findByText(/^No /)
  expect(screen.queryByText(/Revisar con/)).toBeNull()
})
