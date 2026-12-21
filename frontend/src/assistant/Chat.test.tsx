import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import type { TurnBridge } from './native'
import Assistant from './Assistant'
import { AvailabilityContext, setEnabled } from './model'

const profile = { id: 'a'.repeat(24), name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
const other = { ...profile, id: 'b'.repeat(24), name: 'Otro' }
const adapter = apiClient.defaults.adapter

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  apiClient.defaults.adapter = adapter
  localStorage.clear()
  delete window.invoicesDesktop
})

function openChat(bridge: TurnBridge = async () => ({ mode: 'chat', text: 'Saludos desde tu Mac' })) {
  const assistantTurn = vi.fn(bridge)
  const assistantClose = vi.fn()
  const assistant = vi.fn(async (): Promise<unknown> => ({ cliente: '', concepto: '', precioHora: null, horas: null, vencimientoDias: null }))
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

it('keeps one editable preview, validates the client change and restores a multi-line quote in memory', async () => {
  const { assistant, api, review } = openChat(async (_id, _session, _key, text) =>
    text.startsWith('Perdona') ? { mode: 'chat', text: 'Entendido.' } : { mode: 'invoices' })
  assistant.mockResolvedValueOnce({ cliente: 'Taller Norte', concepto: 'soporte', precioHora: 65, horas: 8, vencimientoDias: null })
  await say('A Taller Norte le dediqué ocho horas al soporte, a 65 la hora')
  await say('Perdona, al final fueron seis')
  expect(screen.getByText(/^390,00/)).toBeTruthy()
  await say('Que sea presupuesto y dale 30 días de validez')
  expect(screen.getByText('Validez de 30 días')).toBeTruthy()
  await say('Añade otra línea de 2 horas de diseño a 40 €/h')
  expect(screen.getByText(/^470,00/)).toBeTruthy()
  await say('Cambia el cliente a Taller Sur')
  expect(screen.queryByRole('button', { name: 'Revisar presupuesto' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Empezar sin conceptos' }))
  expect(screen.queryByText(/^470,00/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer último cambio' }))
  expect(screen.getAllByLabelText('Borrador actual')).toHaveLength(1)
  expect(screen.getByText(/^470,00/)).toBeTruthy()
  await say('Cliente Taller Sur')
  fireEvent.click(screen.getByRole('button', { name: 'Conservar conceptos y precios' }))
  expect(screen.queryByText('Validez de 30 días')).toBeNull()
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Revisar presupuesto' }))
  expect(review).toHaveBeenCalledExactlyOnceWith('budgets', expect.objectContaining({
    cliente: 'Taller Sur', prompt: '', vencimientoDias: null, lines: [
      expect.objectContaining({ horas: 6, precioHora: 65 }), expect.objectContaining({ horas: 2, precioHora: 40 }),
    ],
  }))
  expect(api).not.toHaveBeenCalled()
})

it('identifies homonyms only on demand and keeps the selected NIF out of the model', async () => {
  const { assistant, assistantTurn, review, api } = openChat(async () => ({ mode: 'invoices' }))
  assistant.mockResolvedValueOnce({ cliente: 'Taller Norte', concepto: 'soporte', precioHora: 65, horas: 8, vencimientoDias: null })
  await say('Prepara una factura de soporte para Taller Norte por 8 horas a 65 €/h')
  expect(api).not.toHaveBeenCalled()
  const rows = ['UNO', 'DOS', 'OTRO'].map((taxId, i) => ({
    name: 'Taller Norte', id: String(i), profileId: i === 2 ? other.id : profile.id, taxId,
  }))
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: rows }).mockResolvedValueOnce({ data: rows.slice(0, 2) })
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar cliente' }))
  // Reject the whole mixed response, then allow an explicit retry.
  const retry = await screen.findByRole('button', { name: 'Reintentar búsqueda' })
  expect(screen.queryByRole('button', { name: /Elegir Taller Norte/ })).toBeNull()
  fireEvent.click(retry)
  fireEvent.click(await screen.findByRole('button', { name: 'Elegir Taller Norte · DOS' }))
  expect(get).toHaveBeenCalledWith('/clients', expect.objectContaining({ headers: { 'X-Profile-Id': profile.id } }))
  await say('Súmale dos horas')
  fireEvent.click(screen.getByRole('button', { name: 'Revisar factura' }))
  expect(review).toHaveBeenCalledExactlyOnceWith('invoices', expect.objectContaining({ sourceTaxId: 'DOS', horas: 10 }))
  expect(JSON.stringify(assistantTurn.mock.calls)).not.toContain('DOS')
})

it('accepts a quoted amount from a free-form amendment and rejects an invented one', async () => {
  const { assistant, review } = openChat(async () => ({ mode: 'invoices' }))
  assistant.mockResolvedValueOnce({ cliente: 'Taller Norte', concepto: 'soporte', precioHora: 65, horas: 8, vencimientoDias: null })
    .mockResolvedValueOnce({ field: 'horas', change: 'replace', value: 'cinco' })
    .mockResolvedValueOnce({ field: 'horas', change: 'replace', value: '9' })
  await say('Prepara una factura de soporte para Taller Norte por 8 horas a 65 €/h')
  const phrase = 'Tras revisar el parte me salen cinco horas en total'
  await say(phrase)
  expect(assistant).toHaveBeenLastCalledWith(profile.id, expect.any(String), 'amend', phrase)
  expect(screen.getByText(/^325,00/)).toBeTruthy()
  type('El parte correcto indica 19 horas en total')
  fireEvent.keyDown(field(), { key: 'Enter' })
  expect((await screen.findByRole('alert')).textContent).toContain('conservado')
  fireEvent.click(screen.getByRole('button', { name: 'Revisar factura' }))
  expect(review).toHaveBeenCalledExactlyOnceWith('invoices', expect.objectContaining({ horas: 5 }))
})

it('accepts a model request to undo only the last local change', async () => {
  const { assistant, api, review } = openChat(async (_id, _session, _key, text) =>
    text === 'Vuelve un paso atrás' ? { mode: 'budgets', edit: 'undo' } : { mode: 'budgets' })
  assistant.mockResolvedValueOnce({ cliente: 'Taller Norte', concepto: 'soporte', precioHora: 65, horas: 8, vencimientoDias: null })
  await say('Presupuesto para Taller Norte por 8 horas de soporte a 65 €/h')
  await say('6 horas')
  expect(screen.getByText(/^390,00/)).toBeTruthy()
  await say('Vuelve un paso atrás')
  expect(screen.getByText(/^520,00/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Deshacer último cambio' })).toBeNull()
  expect(review).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
})

it('keeps bounded undo through help, a mode change and a reopened worker without another read', async () => {
  const { assistant, assistantTurn, assistantClose, api, review } = openChat(async (_id, _session, _key, text) =>
    text === 'hola' ? { mode: 'chat', text: 'Buenas' } : { mode: 'invoices' })
  assistant.mockResolvedValueOnce({ cliente: 'Estudio Sur', concepto: 'Soporte', precioHora: 50, horas: 2, vencimientoDias: null })
  await say('Prepara una factura de soporte para Estudio Sur por 2 h a 50 €/h')
  await say('3 horas')
  await say('4 horas')
  type('Pregunta en curso')
  fireEvent.click(screen.getByRole('button', { name: 'Presupuesto' }))
  expect(assistantClose).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
  expect(field().value).toBe('Pregunta en curso')
  await say('hola')
  expect(assistantTurn.mock.calls[3][1]).not.toBe(assistantTurn.mock.calls[0][1])
  expect(assistantTurn.mock.calls[3][4].slice(-1)[0]?.user).toBe('4 horas')
  for (const n of [3, 2]) {
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer último cambio' }))
    expect(screen.getByLabelText('Borrador actual').textContent).toContain(n + ' h')
  }
  expect(screen.queryByRole('button', { name: 'Deshacer último cambio' })).toBeNull()
  expect(assistant).toHaveBeenCalledOnce()
  expect(review).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
})
