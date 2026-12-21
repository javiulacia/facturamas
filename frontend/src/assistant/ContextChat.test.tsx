import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import type { TurnBridge } from './native'
import Queries from './Queries'

const profileId = 'a'.repeat(24)
const profile = { id: profileId, name: 'Perfil de prueba', defaultCurrency: 'EUR' } as Profile
const budget = '¿Puedes preparar un presupuesto de 2400 € a Brisa?'
const search = 'Busca al cliente Brisa y utiliza la razón social'
const retry = '¿Y por Grupo Brisa?'
const recap = '¿Qué estábamos haciendo?'
const concept = 'concepto Consultoría'
const client = { id: 'b'.repeat(24), profileId, name: 'Grupo Brisa del Norte, S.L.', taxId: 'DEMO-UNO', email: 'privado@example.invalid' }
const adapter = apiClient.defaults.adapter

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.restoreAllMocks()
  delete window.invoicesDesktop
})

function openChat() {
  const unexpected = vi.fn().mockRejectedValue(Error('Unexpected request'))
  apiClient.defaults.adapter = unexpected
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue(Error('Unexpected read'))
  const assistantTurn = vi.fn<TurnBridge>(async (_profile, _session, _key, text) => {
    switch (text) {
      case 'hola': return { mode: 'chat', text: '¡Hola! ¿En qué te ayudo?' }
      case search: return { mode: 'customer', term: 'Brisa', assign: true }
      case retry: return { mode: 'customer', term: 'Grupo Brisa', assign: false }
      case recap: return { mode: 'recap' }
      case budget:
      case concept: return { mode: 'budgets' }
      default: throw Error('Unexpected turn')
    }
  })
  const assistant = vi.fn(async () => ({
    cliente: 'Brisa', concepto: '', precioFijo: true, precioHora: 2400, horas: null, vencimientoDias: null,
  }))
  const review = vi.fn()
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant, assistantTurn }
  render(<MemoryRouter><Queries profileId={profileId} chat={{ profile, review }} /></MemoryRouter>)

  function verifyReads(count: number) {
    expect(get).toHaveBeenCalledTimes(count)
    for (const [path, config] of get.mock.calls) {
      expect(path).toBe('/clients')
      expect(config?.headers?.['X-Profile-Id']).toBe(profileId)
    }
    expect(unexpected).not.toHaveBeenCalled()
    expect(assistant).toHaveBeenCalledExactlyOnceWith(profileId, expect.any(String), 'draft', budget)
    const sent = JSON.stringify(assistantTurn.mock.calls)
    for (const secret of [client.name, client.email, client.id, 'DEMO-']) expect(sent).not.toContain(secret)
  }
  return { get, review, turns: assistantTurn.mock.calls, verifyReads }
}

async function ask(text: string) {
  const input = screen.getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await screen.findByRole('button', { name: 'Enviar' })
}

function preview() {
  const current = screen.getByLabelText('Borrador actual')
  expect(current.textContent).toMatch(/2\.?400,00/)
  return current
}

function reviewBudget(review: ReturnType<typeof vi.fn>, name: string, taxId?: string) {
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(within(preview()).getByRole('button', { name: 'Revisar presupuesto' }))
  expect(review).toHaveBeenCalledExactlyOnceWith('budgets', expect.objectContaining({
    cliente: name, concepto: 'Consultoría', precioFijo: true, precioHora: 2400, horas: null,
  }))
  expect(review.mock.calls[0][1].sourceTaxId).toBe(taxId)
}

it('retains the assignment request after an empty search and resumes one verified quote after a recap', async () => {
  const { get, review, turns, verifyReads } = openChat()
  get.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [client] })
  await ask('hola')
  await ask(budget)
  expect(get).not.toHaveBeenCalled()
  expect(preview().textContent).toContain('Brisa')
  await ask(search)
  expect(preview().textContent).toContain('Brisa')
  expect(turns[2][7]).toMatchObject({ draft: 'budgets', customer: 'unverified', missing: expect.arrayContaining(['concepto']) })
  await ask(retry)
  expect(turns[3][7]).toMatchObject({ draft: 'budgets', search: 'none' })
  expect(preview().textContent).toContain(client.name)
  expect(preview().textContent).toContain(client.taxId)
  await ask(recap)
  expect(turns[4][7]).toMatchObject({ draft: 'budgets', search: 'one', customer: 'selected' })
  expect(turns[4][4].map(entry => entry.user)).toEqual(expect.arrayContaining([search, retry]))
  const summary = screen.getByRole('log').lastElementChild?.querySelector('.ai-response .ai-text')
  expect(summary?.textContent).toMatch(/presupuesto/i)
  expect(summary?.textContent).toMatch(/concepto/i)
  await ask(concept)
  expect(screen.queryByRole('alert')).toBeNull()
  reviewBudget(review, client.name, client.taxId)
  verifyReads(2)
})

it('requires a choice between homonyms before applying a customer identity to the quote', async () => {
  const { get, review, turns, verifyReads } = openChat()
  const other = { ...client, id: 'c'.repeat(24), taxId: 'DEMO-DOS' }
  get.mockResolvedValueOnce({ data: [client, other] })
  await ask(budget)
  await ask(search)
  expect(preview().textContent).not.toContain('DEMO-')
  const choices = screen.getAllByRole('button', { name: 'Elegir cliente' })
  expect(choices).toHaveLength(2)
  fireEvent.click(choices[1])
  expect(preview().textContent).toContain(other.taxId)
  await ask(concept)
  expect(turns[2][7]).toMatchObject({ draft: 'budgets', customer: 'selected' })
  reviewBudget(review, other.name, other.taxId)
  verifyReads(1)
})

it('keeps the original unverified quote editable when the customer directory is unavailable', async () => {
  const { get, review, verifyReads } = openChat()
  get.mockRejectedValueOnce(Error('No se pudo consultar el directorio'))
  await ask(budget)
  await ask(search)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(preview().textContent).toContain('Brisa')
  await ask(concept)
  reviewBudget(review, 'Brisa')
  verifyReads(1)
})

it('can apply a historical concept to a verified customer, retain it beyond the transcript and undo locally', async () => {
  const { get, review, turns } = openChat()
  const source = {
    id: '1'.repeat(24), number: 'F-88', profileId, issueDate: '2026-01-03', currency: 'EUR', billingUnit: 'service',
    status: 'paid', client: { name: 'Antigua razón social', taxId: client.taxId },
    lines: [{ description: 'Trabajo confidencial', quantity: 1, unitPrice: 819 }],
  }
  get.mockResolvedValueOnce({ data: [client] }).mockResolvedValueOnce({ data: [
    source, { ...source, id: '2'.repeat(24), client: { name: client.name, taxId: 'DEMO-OTRO' },
      lines: [{ ...source.lines[0], description: 'Concepto ajeno' }] },
  ] })
  await ask(budget)
  await ask(search)
  expect(get).toHaveBeenCalledTimes(1)
  fireEvent.click(within(preview()).getByText('Consultar historial'))
  const apply = await screen.findByRole('button', { name: /Usar en el chat · Trabajo confidencial/ })
  expect(get).toHaveBeenLastCalledWith('/reports/history', { headers: { 'X-Profile-Id': profileId }, signal: expect.any(AbortSignal) })
  expect(screen.queryByText(/Concepto ajeno/)).toBeNull()
  fireEvent.click(apply)
  for (let n = 0; n < 5; n++) await ask('hola')
  await ask(recap)
  expect(preview().textContent).toContain(client.name)
  expect(preview().textContent).toContain('Trabajo confidencial')
  expect(turns[turns.length - 1][7]).toMatchObject({ draft: 'budgets', missing: [], customer: 'selected' })
  // Session/turn UUIDs can contain the digits of a price by coincidence.
  const payloads = turns.map(([, , , prompt, history, , focus, context]) => ({ prompt, history, focus, context }))
  for (const value of ['Trabajo confidencial', client.name, client.taxId, '819', 'F-88']) {
    expect(JSON.stringify(payloads)).not.toContain(value)
    expect(JSON.stringify(localStorage)).not.toContain(value)
  }
  fireEvent.click(within(preview()).getByText('Deshacer último cambio'))
  expect(preview().textContent).toContain('Concepto por completar')
  expect(preview().textContent).toContain(client.name)
  expect(get).toHaveBeenCalledTimes(2)
  expect(review).not.toHaveBeenCalled()
})
