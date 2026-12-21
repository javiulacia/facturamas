import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Profile } from '../types'
import Assistant from './Assistant'
import { AvailabilityContext, setEnabled, useModelStatus } from './model'
import { checkCurrency, draftSchema } from './domain/documents'

const profile = { id: 'a'.repeat(24), name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
const draft = { cliente: 'Taller Norte', concepto: 'Soporte', horas: 8, precioHora: 65, vencimientoDias: null }
afterEach(() => {
  cleanup()
  localStorage.clear()
  delete window.invoicesDesktop
})

it('opts in per profile and delivers only a reviewable draft', async () => {
  const assistant = vi.fn(async (_id, _key, task) => task === 'status' ? { available: true } : draft)
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled('b'.repeat(24), true)
  const review = vi.fn()
  function Screen() {
    return <AvailabilityContext.Provider value={useModelStatus(profile.id!)}>
      <Assistant profile={profile} initial="budgets" review={review} />
    </AvailabilityContext.Provider>
  }
  render(<Screen />)
  await screen.findByText(/Modelo disponible/)
  expect(assistant).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Soporte' } })
  fireEvent.click(screen.getByText('Preparar borrador'))
  await vi.waitFor(() => expect(review).toHaveBeenCalledWith('budgets', { ...draft, prompt: 'Soporte' }))
  expect(assistant).toHaveBeenCalledWith(profile.id, expect.any(String), 'draft', 'Soporte')
  expect(JSON.stringify(localStorage)).not.toContain('Soporte')
})

it('blocks invalid numbers and ignores model-supplied identity and taxes', () => {
  expect(draftSchema.safeParse({ ...draft, horas: -2 }).success).toBe(false)
  expect(draftSchema.safeParse({ ...draft, precioFijo: true }).success).toBe(false)
  expect(draftSchema.safeParse({ ...draft, precioFijo: true, horas: null, precioHora: null }).success).toBe(false)
  expect(draftSchema.parse({ ...draft, profileId: 'other', vat: 7 })).toEqual(draft)
})

it('blocks activation even with an existing preference on an incompatible Mac', () => {
  const assistant = vi.fn()
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled(profile.id!, true)
  render(<AvailabilityContext.Provider value={{ status: { available: false, reason: 'Incompatible' }, refresh: vi.fn() }}>
    <Assistant profile={profile} review={vi.fn()} />
  </AvailabilityContext.Provider>)
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(assistant).not.toHaveBeenCalled()
})

it('prevents silently changing the currency of a price', () => {
  expect(() => checkCurrency('Soporte 65 USD', 'EUR')).toThrow()
  expect(() => checkCurrency('Soporte 65USD/h', 'EUR')).toThrow()
  expect(() => checkCurrency('Dos horas por 20 libras', 'EUR')).toThrow()
  expect(() => checkCurrency('Dos horas a 120 €', 'EUR')).not.toThrow()
})

it('routes free text locally and requires explicit review in chat', async () => {
  const assistantTurn = vi.fn(async () => ({ mode: 'budgets' }))
  const assistant = vi.fn(async (_id, _key, _task) => draft)
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant, assistantTurn }
  setEnabled(profile.id!, true)
  const review = vi.fn()
  render(<AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
    <Assistant profile={profile} review={review} />
  </AvailabilityContext.Provider>)
  const prompt = 'Necesito una oferta para Taller Norte por soporte técnico'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: prompt } })
  fireEvent.click(screen.getByText('Enviar'))
  const next = await screen.findByText('Revisar presupuesto')
  expect(assistantTurn).toHaveBeenCalledOnce()
  expect(assistant.mock.calls.map(args => args[2])).toEqual(['draft'])
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(next)
  expect(review).toHaveBeenCalledWith('budgets', { ...draft, prompt })
  fireEvent.click(screen.getByText('Limpiar conversación'))
  expect(screen.queryByText(prompt)).toBeNull()
  expect(JSON.stringify(localStorage)).not.toContain('Taller Norte')
})

it('offers historical rates through the chat without sending records to the model', async () => {
  const { apiClient } = await import('../services/api')
  const assistant = vi.fn(async () => ({ ...draft, precioHora: null }))
  const assistantTurn = vi.fn(async () => ({ mode: 'invoices' }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant, assistantTurn }
  setEnabled(profile.id!, true)
  const review = vi.fn()
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [{
    id: '1'.repeat(24), number: 'TN-1', profileId: profile.id, issueDate: '2025-01-03', currency: 'EUR', billingUnit: 'hours',
    status: 'paid', client: { name: draft.cliente, taxId: 'DEMO' },
    lines: [{ description: 'Soporte', quantity: 3, unitPrice: 65 }],
  }] })
  try {
    render(<AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
      <Assistant profile={profile} review={review} />
    </AvailabilityContext.Provider>)
    const prompt = 'Factura las ocho horas de soporte para Taller Norte a mi tarifa habitual'
    fireEvent.change(screen.getByRole('textbox'), { target: { value: prompt } })
    fireEvent.click(screen.getByText('Enviar'))
    const button = await screen.findByText('Consultar historial')
    expect(get).not.toHaveBeenCalled()
    fireEvent.click(button)
    fireEvent.click(await screen.findByText(/Revisar con 65/))
    expect(assistant).toHaveBeenCalledOnce()
    expect(review).toHaveBeenCalledWith('invoices', { ...draft, prompt, sourceTaxId: 'DEMO' })
  } finally { get.mockRestore() }
})

it('retains the chat on a transient focus failure, but respects an explicit loss of model availability', async () => {
  const assistant = vi.fn().mockResolvedValueOnce({ available: true }).mockRejectedValueOnce(Error('Busy'))
    .mockResolvedValueOnce({ available: false, reason: 'Incompatible' })
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant,
    assistantTurn: async () => ({ mode: 'chat', text: 'Seguimos en esta pestaña' }) }
  setEnabled(profile.id!, true)
  function Screen() {
    return <AvailabilityContext.Provider value={useModelStatus(profile.id!)}>
      <Assistant profile={profile} review={vi.fn()} />
    </AvailabilityContext.Provider>
  }
  render(<Screen />)
  const input = await screen.findByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(input, { target: { value: 'Hola' } })
  fireEvent.click(screen.getByText('Enviar'))
  await screen.findByText('Seguimos en esta pestaña')
  fireEvent.focus(window)
  const retry = await screen.findByText('Volver a comprobar el modelo')
  expect(screen.getByText('Seguimos en esta pestaña')).toBeTruthy()
  fireEvent.click(retry)
  await screen.findByText('Incompatible')
  expect(screen.queryByRole('textbox')).toBeNull()
})
