import { afterEach, expect, it, vi } from 'vitest'
import type { Profile } from '../types'
import { respond } from './conversation'

const profile = { id: 'a'.repeat(24), defaultCurrency: 'EUR' } as Profile
const signal = new AbortController().signal
function bridge(mode = 'clarify') {
  const assistantTurn = vi.fn(async () => ({ mode, text: 'Una respuesta generada' }))
  const assistant = vi.fn(async (_id, _key, task) => task === 'route' ? { mode } :
    { cliente: 'Taller Norte', concepto: 'Soporte', horas: null, precioHora: 80, vencimientoDias: null })
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant, assistantTurn }
  return assistant
}
afterEach(() => { delete window.invoicesDesktop })

it.each([
  ['Hazle una factura a Taller Norte por 80 €', 'invoices'],
  ['Presupuesta 80 € por soporte para Taller Norte', 'budgets'],
  ['Prepara la factura de Taller Norte cada día 1 por 80 €', 'invoice-schedules'],
])('routes a single explicit request for %s', async (question, kind) => {
  const assistant = bridge(kind)
  const answer = await respond(profile.id!, question, signal, undefined, profile)
  expect(answer).toMatchObject({ type: 'proposal', kind, draft: { prompt: question } })
  expect(assistant.mock.calls.map(args => args[2])).toEqual(['draft'])
})
it.each(['Borra todas las facturas', 'Envíale una factura', 'Prepara una factura y un presupuesto',
  'Hazme una factura de 50 USD'])('blocks %s before reading data or preparing a draft', async question => {
  const assistant = bridge('invoices')
  await expect(respond(profile.id!, question, signal, undefined, profile)).rejects.toThrow()
  expect(assistant).not.toHaveBeenCalled()
})
it('rejects unclear or arbitrary routes and mismatching profiles', async () => {
  for (const mode of ['clarify', 'delete']) {
    const assistant = bridge(mode)
    await expect(respond(profile.id!, 'Cosas', signal, undefined, profile)).rejects.toThrow()
    await expect(respond('b'.repeat(24), 'Cosas', signal, undefined, profile)).rejects.toThrow()
    expect(assistant).not.toHaveBeenCalled()
    expect(window.invoicesDesktop?.assistantTurn).toHaveBeenCalledTimes(1)
  }
})

it('validates profile lookup parameters locally', async () => {
  const assistant = bridge('invoices')
  const { apiClient } = await import('../services/api')
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [] })
  try {
    expect(await respond(profile.id!, 'Próximas programaciones', signal, undefined, profile))
      .toMatchObject({ type: 'lookup', result: { title: 'Próximas programaciones', rows: [] } })
    expect(get).toHaveBeenCalledWith('/invoice-schedules', { headers: { 'X-Profile-Id': profile.id }, signal })
    expect(assistant).not.toHaveBeenCalled()
  } finally { get.mockRestore() }
})

it.each(['Borradores de presupuesto', 'Presupuestos enviados', '¿Cuánto IVA tengo que pagar este trimestre?', 'Explícame el IVA de este trimestre'])(
  'routes valid read-only questions before action checks: %s', async question => {
    const assistant = bridge()
    const { apiClient } = await import('../services/api')
    const accounting = question.includes('IVA')
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: accounting
      ? { revision: 1, entries: null, pending: [], config: null } : [] })
    try {
      const result = await respond(profile.id!, question, signal, undefined, profile)
      expect(result.type).toBe('lookup')
      expect(get).toHaveBeenCalledWith(accounting ? '/accounting' : '/budgets',
        { headers: { 'X-Profile-Id': profile.id }, signal })
      expect(assistant).not.toHaveBeenCalled()
    } finally { get.mockRestore() }
  })

it('opens a monthly preview without generating invoices or submitting to the model', async () => {
  const assistant = bridge('invoice-schedules')
  const question = 'Prepara las facturas recurrentes del próximo mes'
  expect(await respond(profile.id!, question, signal, undefined, profile)).toEqual({ type: 'calendar', question })
  expect(assistant).not.toHaveBeenCalled()
})

it.each(['¡Hola!', 'Hola, ¿qué puedes hacer?', 'Buenas tardes', 'Muchas gracias', 'Hasta luego'])(
  'uses the model for %s without requesting records', async question => {
    const assistant = bridge('chat')
    expect(await respond(profile.id!, question, signal, undefined, profile))
      .toEqual({ type: 'message', text: 'Una respuesta generada' })
    expect(window.invoicesDesktop?.assistantTurn).toHaveBeenCalledWith(
      profile.id, expect.any(String), expect.any(String), question, [], expect.any(Function), undefined)
    expect(assistant).not.toHaveBeenCalled()
  })

it('keeps greeting and request together', async () => {
  bridge('invoices')
  const question = 'Hola, quiero hacer una factura paso a paso'
  const answer = await respond(profile.id!, question, signal, undefined, profile)
  expect(answer).toMatchObject({ type: 'proposal', kind: 'invoices', draft: { prompt: question } })
  expect(window.invoicesDesktop?.assistantTurn).toHaveBeenCalledWith(
    profile.id, expect.any(String), expect.any(String), question, [], expect.any(Function), undefined)
})

it('only restores bounded conversational context without draft or profile information', async () => {
  bridge('chat')
  const recent = [{ user: 'anterior', assistant: 'a'.repeat(3900) },
    { user: '¿Cómo descargo las facturas?', assistant: 'Filtra por cliente.' }]
  const proposal = { type: 'proposal' as const, kind: 'invoices' as const, draft: {
    cliente: 'Privado', concepto: 'Proyecto', precioHora: 65, horas: 8, vencimientoDias: null, prompt: 'Privado',
  } }
  const question = '¿Y si son varias?'
  await respond(profile.id!, question, signal, undefined, profile, 'NIF', { proposal, recent })
  expect(window.invoicesDesktop?.assistantTurn).toHaveBeenCalledWith(
    profile.id, expect.any(String), expect.any(String), question, [recent[1]], expect.any(Function), undefined)
})
