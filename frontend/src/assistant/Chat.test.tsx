import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import type { TurnBridge } from './dialogue'
import Assistant from './Assistant'
import { AvailabilityContext, setEnabled } from './model'

const profile = { id: 'a'.repeat(24), name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
const other = { ...profile, id: 'b'.repeat(24), name: 'Otro' }
const adapter = apiClient.defaults.adapter

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  localStorage.clear()
  delete window.invoicesDesktop
})

function openChat(bridge: TurnBridge = async () => ({ mode: 'chat', text: 'Saludos desde tu Mac' })) {
  const assistantTurn = vi.fn(bridge)
  const assistantClose = vi.fn()
  const assistant = vi.fn(async () => ({ cliente: '', concepto: '', precioHora: null, horas: null, vencimientoDias: null }))
  const review = vi.fn()
  const api = vi.fn().mockRejectedValue(Error('Unexpected request'))
  apiClient.defaults.adapter = api
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant, assistantTurn, assistantClose }
  setEnabled(profile.id!, true)
  setEnabled(other.id, true)
  const view = (active: Profile) => <AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
    <Assistant profile={active} review={review} />
  </AvailabilityContext.Provider>
  const { rerender } = render(view(profile))
  return { assistant, assistantTurn, assistantClose, api, review, switchProfile: () => rerender(view(other)) }
}

const field = () => screen.getByRole('textbox', { name: 'Mensaje' }) as HTMLTextAreaElement
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

async function say(text: string) {
  type(text)
  fireEvent.keyDown(field(), { key: 'Enter' })
  await screen.findByRole('button', { name: 'Enviar' })
  expect(screen.queryByRole('alert')).toBeNull()
}

it('sends hola to the model without reading invoices and respects composition and Shift+Enter', async () => {
  const { assistant, assistantTurn, api } = openChat()
  type('hola')
  fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  expect(field().value).toBe('hola')
  expect(screen.getByRole('log').textContent).not.toContain('hola')
  fireEvent.keyDown(field(), { key: 'Enter' })
  await screen.findByText('Saludos desde tu Mac')
  expect(assistantTurn.mock.calls[0][3]).toBe('hola')
  expect(field().value).toBe('')
  expect(screen.getByRole('log').textContent).toMatch(/hola.*Saludos desde tu Mac/)
  expect(assistant).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
})

it('keeps one current draft through short answers and corrections until explicit review', async () => {
  const { assistant, api, review } = openChat(async () => ({ mode: 'invoices' }))
  await say('Quiero hacer una factura')
  expect(screen.getByText(/¿Para qué cliente/)).toBeTruthy()
  await say('Taller Norte')
  expect(screen.getByText(/¿Qué concepto/)).toBeTruthy()
  await say('soporte')
  await say('8 horas')
  expect(screen.getByText(/¿Qué tarifa/)).toBeTruthy()
  await say('65')
  expect(screen.getByText(/^8 h · 65,00/)).toBeTruthy()
  await say('mejor 6 horas')
  await say('pago a 30 días')
  expect(screen.getByText(/^6 h · 65,00/)).toBeTruthy()
  expect(screen.getByText('Plazo de pago de 30 días')).toBeTruthy()
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Revisar factura' }))
  expect(review).toHaveBeenCalledExactlyOnceWith('invoices', expect.objectContaining({
    cliente: 'Taller Norte', concepto: 'soporte', horas: 6, precioHora: 65, vencimientoDias: 30,
  }))
  expect(assistant).toHaveBeenCalledOnce()
  expect(api).not.toHaveBeenCalled()
  expect(JSON.stringify(localStorage)).not.toContain('Taller Norte')
})

it('restores a cancelled message and ignores a late model response', async () => {
  let finish!: (value: unknown) => void
  const pending = new Promise(resolve => { finish = resolve })
  const { assistantTurn, assistantClose } = openChat(async (_id, _session, _key, prompt, _history, update) => {
    if (prompt === 'hola') return { mode: 'chat', text: 'Aquí estoy' }
    update('Primera frase.')
    update('Primera frase. Segunda frase.')
    return pending
  })
  const text = '¿Cómo descargo las facturas?'
  type(text)
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  const [id, session] = assistantTurn.mock.calls[0]
  expect(screen.getAllByText(/Primera frase/)).toHaveLength(1)
  expect(screen.getByText('Primera frase. Segunda frase.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(assistantClose).toHaveBeenCalledWith(id, session)
  expect(field().value).toBe(text)
  await say('hola')
  await act(async () => { finish({ mode: 'chat', text: 'Respuesta tardía' }) })
  expect(screen.queryByText('Respuesta tardía')).toBeNull()
  expect(screen.getByText('Aquí estoy')).toBeTruthy()
})

it('discards the visible conversation and model context on clear and profile switch', async () => {
  const { assistantTurn, assistantClose, switchProfile } = openChat()
  await say('¿Cómo creo un presupuesto?')
  await say('¿Cómo puedo revisarlo?')
  const first = assistantTurn.mock.calls[0][1]
  expect(assistantTurn.mock.calls[1][1]).toBe(first)
  expect(assistantTurn.mock.calls[1][4][0].user).toContain('presupuesto')
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar conversación' }))
  expect(assistantClose).toHaveBeenCalledWith(profile.id, first)
  expect(screen.queryByText('Saludos desde tu Mac')).toBeNull()
  await say('¿Cómo descargo las facturas?')
  expect(assistantTurn.mock.calls[2][4]).toEqual([])
  expect(assistantTurn.mock.calls[2][1]).not.toBe(first)
  type('Texto sin enviar')
  switchProfile()
  expect(field().value).toBe('')
  expect(screen.queryByText('Saludos desde tu Mac')).toBeNull()
  expect(assistantClose).toHaveBeenCalledWith(profile.id, assistantTurn.mock.calls[2][1])
  await say('¿Cómo creo una factura?')
  expect(assistantTurn.mock.calls[3][0]).toBe(other.id)
  expect(assistantTurn.mock.calls[3][4]).toEqual([])
})
