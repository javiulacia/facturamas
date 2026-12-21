import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import Assistant from './Assistant'
import { AvailabilityContext, setEnabled, type Bridge } from './model'

const profile = { id: 'a'.repeat(24), name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
const other = { ...profile, id: 'b'.repeat(24), name: 'Otro' }
const adapter = apiClient.defaults.adapter

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  localStorage.clear()
  delete window.invoicesDesktop
})

function openChat(bridge: Bridge = async () => ({ mode: 'query' })) {
  const assistant = vi.fn(bridge)
  const review = vi.fn()
  const api = vi.fn().mockRejectedValue(Error('Unexpected request'))
  apiClient.defaults.adapter = api
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled(profile.id!, true)
  setEnabled(other.id, true)
  const view = (active: Profile) => <AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
    <Assistant profile={active} review={review} />
  </AvailabilityContext.Provider>
  const { rerender } = render(view(profile))
  return { assistant, api, review, switchProfile: () => rerender(view(other)) }
}

const field = () => screen.getByRole('textbox', { name: 'Mensaje' }) as HTMLTextAreaElement
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

async function say(text: string) {
  type(text)
  fireEvent.keyDown(field(), { key: 'Enter' })
  await screen.findByRole('button', { name: 'Enviar' })
  expect(screen.queryByRole('alert')).toBeNull()
}

it('answers hola without consulting the model or invoices and respects composition and Shift+Enter', async () => {
  const { assistant, api } = openChat()
  type('hola')
  fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  expect(field().value).toBe('hola')
  expect(screen.getByRole('log').textContent).not.toContain('hola')
  fireEvent.keyDown(field(), { key: 'Enter' })
  await screen.findByText(/^¡Hola!/)
  expect(field().value).toBe('')
  expect(screen.getByRole('log').textContent).toMatch(/hola.*¡Hola!/)
  expect(assistant).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
})

it('keeps one current draft through short answers and corrections until explicit review', async () => {
  const { assistant, api, review } = openChat()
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
  expect(assistant).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
  expect(JSON.stringify(localStorage)).not.toContain('Taller Norte')
})

it('restores a cancelled message and ignores a late model response', async () => {
  let finish!: (value: unknown) => void
  const pending = new Promise(resolve => { finish = resolve })
  const { assistant } = openChat(async (_id, _key, task) => task === 'cancel' ? undefined : pending)
  const text = '¿Cómo descargo las facturas?'
  type(text)
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  const [id, key, task] = assistant.mock.calls[0]
  expect(task).toBe('chat')
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(assistant).toHaveBeenLastCalledWith(id, key, 'cancel', '')
  expect(field().value).toBe(text)
  await say('hola')
  await act(async () => { finish({ text: 'Respuesta tardía' }) })
  expect(screen.queryByText('Respuesta tardía')).toBeNull()
  expect(screen.getByText(/^¡Hola!/)).toBeTruthy()
})

it('discards the visible conversation and model context on clear and profile switch', async () => {
  const { assistant, switchProfile } = openChat(async () => ({ text: 'Respuesta local' }))
  await say('¿Cómo creo un presupuesto?')
  await say('¿Cómo puedo revisarlo?')
  expect(assistant.mock.calls[1][3]).toContain('presupuesto')
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar conversación' }))
  expect(screen.queryByText('Respuesta local')).toBeNull()
  await say('¿Cómo descargo las facturas?')
  expect(assistant.mock.calls[2][3]).not.toContain('presupuesto')
  type('Texto sin enviar')
  switchProfile()
  expect(field().value).toBe('')
  expect(screen.queryByText('Respuesta local')).toBeNull()
  await say('¿Cómo creo una factura?')
  expect(assistant).toHaveBeenLastCalledWith(other.id, expect.any(String), 'chat', 'Usuario: ¿Cómo creo una factura?')
})
