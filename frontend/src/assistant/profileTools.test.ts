import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { profileTool, runProfileTool } from './profileTools'

const profileId = 'a'.repeat(24)
const id = '1'.repeat(24)
const client = { profileId, id, name: 'Taller Peña', taxId: 'B00000001', email: 'taller@example.test' }
const invoice = { profileId, id, number: 'TN-2026-00028', client, grandTotal: 121, currency: 'EUR', status: 'paid' }
const schedule = { profileId, id, name: 'Cuota', client, active: true, nextRunDate: '2027-01-02T00:00:00Z' }

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each([
  ['¿Puedes buscar al cliente Taller Peña?', 'Clientes'],
  ['Localiza la ficha del cliente Taller Peña', 'Clientes'],
  ['¿Cuál es el NIF del cliente Peña?', 'Clientes'],
  ['Muéstrame la factura TN-2026-00028', 'Factura por número'],
  ['¿Está cobrada la factura n.º 28?', 'Factura por número'],
  ['¿Qué presupuestos tengo abiertos?', 'Presupuestos'],
  ['Presupuestos pendientes de respuesta', 'Presupuestos'],
  ['¿Cuáles son los presupuestos que siguen abiertos?', 'Presupuestos'],
  ['Mis borradores de presupuesto', 'Presupuestos'],
  ['Enséñame las próximas programaciones, por favor.', 'Programaciones'],
  ['¿Qué facturas tengo programadas?', 'Programaciones'],
  ['¿Cuándo se emite la siguiente factura recurrente?', 'Programaciones'],
  ['¿Qué programaciones tengo activas?', 'Programaciones'],
  ['¿Cuáles son las próximas facturas recurrentes?', 'Programaciones'],
])('routes a local request: %s', (question, name) => {
  expect(profileTool(question)).toBe(name)
})

it('leaves reports, drafts, changes, unsupported filters and other domains alone', () => {
  for (const question of [
    'IVA del trimestre', '¿Qué cliente me debe más?', '¿Cuánto facturé al cliente Taller Peña?',
    'Lista las facturas de Taller Peña', 'Pendientes de cobro', 'Cliente Taller Peña facturas pendientes',
    'Crea la factura TN-2026-00028', 'Prepara un presupuesto', 'Emite las facturas programadas',
    'Borra el cliente Taller Peña', 'Modifica la factura 28', 'Programaciones de enero',
    'Presupuestos abiertos de febrero', 'Gastos por proveedor', 'Consulta el banco', 'Libro mayor',
  ]) expect(profileTool(question), question).toBeNull()
})

const routes = [
  ['Busca cliente Peña', '/clients'],
  ['Factura TN-2026-00028', '/reports/invoices'],
  ['Presupuestos abiertos', '/budgets'],
  ['Próximas programaciones', '/invoice-schedules'],
]

it.each(routes)('only performs a profile-bound GET for %s', async (question, path) => {
  const post = vi.spyOn(apiClient, 'post').mockRejectedValue(new Error('POST no permitido'))
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: path === '/reports/invoices' ? { items: [] } : null })
  const { signal } = new AbortController()
  const result = await runProfileTool(profileId, question, signal)
  expect(get).toHaveBeenCalledExactlyOnceWith(path, { signal, headers: { 'X-Profile-Id': profileId } })
  expect(post).not.toHaveBeenCalled()
  expect(result.rows).toEqual([])
  expect(result.detail).toContain('Sin coincidencias')
})

it.each(routes)('rejects mixed or unverifiable data before filtering for %s', async (question, path) => {
  const get = vi.spyOn(apiClient, 'get')
  for (const bad of [{ profileId: 'b'.repeat(24) }, {}, null]) {
    const list = [{ profileId }, bad]
    get.mockResolvedValueOnce({ data: path === '/reports/invoices' ? { items: list } : list })
    await expect(runProfileTool(profileId, question, new AbortController().signal)).rejects.toThrow('perfil')
  }
})

it('rejects invalid requests before reading and discards late results after cancellation', async () => {
  const get = vi.spyOn(apiClient, 'get')
  const controller = new AbortController()
  const ask = (id: string, q: string) => runProfileTool(id, q, controller.signal)
  await expect(ask('', 'Presupuestos abiertos')).rejects.toThrow('perfil')
  await expect(ask(profileId, 'Emitir todas')).rejects.toThrow('consulta')
  expect(get).not.toHaveBeenCalled()
  get.mockResolvedValueOnce({ data: [client] })
  const reading = ask(profileId, 'Localiza cliente Peña')
  controller.abort()
  await expect(reading).rejects.toMatchObject({ name: 'AbortError' })
  await expect(ask(profileId, 'Cliente Peña')).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).toHaveBeenCalledTimes(1)
})

it('matches names, NIF and email without conflating ñ with n or outputting private fields outside the result', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    { ...client, address: 'Dirección privada' },
    { ...client, name: 'Taller Pena', taxId: 'B00000002', email: 'otro@example.test' },
  ] })
  for (const question of ['Localiza cliente PEÑA', 'Cliente con CIF B-00000001', 'Cliente taller@example.test']) {
    const result = await runProfileTool(profileId, question, new AbortController().signal)
    expect(result.rows).toEqual([{ label: client.name, value: 'B00000001 · taller@example.test', to: '/clients/' + id + '/edit' }])
    expect(JSON.stringify(result)).not.toContain('Dirección privada')
  }
})

it('requires a full series match, but shows collisions for a numeric sequence', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [
    invoice, { ...invoice, number: 'OT-00028', status: 'issued' }, { ...invoice, number: 'TN-2026-00128' },
  ] } })
  const ask = (question: string) => runProfileTool(profileId, question, new AbortController().signal)
  const exact = await ask('Factura tn-2026-00028')
  expect(exact.rows).toHaveLength(1)
  expect(exact.rows[0]).toMatchObject({ label: 'TN-2026-00028 · Taller Peña', to: '/invoices/' + id })
  expect(exact.rows[0].value).toContain('Cobrada')
  expect((await ask('Factura número 28')).rows).toHaveLength(2)
  expect((await ask('Factura nº 8')).rows).toHaveLength(0)
})

it('uses the dashboard definition of open budgets and never substitutes EUR for an invalid currency', async () => {
  const sent = { ...invoice, status: 'sent' }
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    sent, { ...sent, status: 'accepted', currency: '' }, { ...sent, status: 'draft' },
    { ...sent, status: 'converted' }, { ...sent, status: 'rejected' },
    { ...sent, convertedAt: '2026-04-22' }, { ...sent, convertedInvoiceId: '2'.repeat(24) },
  ] })
  const { signal } = new AbortController()
  const open = await runProfileTool(profileId, 'Presupuestos abiertos', signal)
  expect(open.rows).toHaveLength(3)
  expect(open.rows[0].to).toBe('/budgets/' + id)
  expect(open.rows[1].value).toContain('Importe sin verificar')
  expect((await runProfileTool(profileId, 'Presupuestos enviados', signal)).rows).toHaveLength(1)
})

it('orders valid active dates, retaining overdue schedules without advancing them', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 20, 12))
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    schedule, { ...schedule, active: false },
    { ...schedule, nextRunDate: undefined, startDate: '2027-01-02' },
    { ...schedule, nextRunDate: '2026-10-10', endDate: '2026-12-01' }, { ...schedule, endDate: '2027-01-01' },
    { ...schedule, nextRunDate: '2026-10-10' }, { ...schedule, nextRunDate: '2026-02-29' },
  ] })
  const result = await runProfileTool(profileId, 'Próximas programaciones', new AbortController().signal)
  expect(result.rows.map(row => row.value)).toEqual(['Pendiente desde el 10/10/2026', '02/01/2027'])
  expect(result.rows[0].to).toBe('/invoice-schedules/' + id + '/edit')
})

it('limits large results visibly and never constructs a link from an invalid id', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: Array(23).fill({ ...client, id: '../otra' }) })
  const result = await runProfileTool(profileId, 'Cliente Peña', new AbortController().signal)
  expect(result.rows).toHaveLength(20)
  expect(result.detail).toContain('20 de 23')
  expect(result.rows[0].to).toBeUndefined()
})

it('preserves NUM if it is part of an invoice series', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: ['NUM00028', 'DEV-28'].map(number =>
    ({ profileId, number, client, grandTotal: 10, currency: 'EUR', status: 'paid' })) } })
  const { rows } = await runProfileTool(profileId, 'Factura NUM00028', new AbortController().signal)
  expect(rows).toHaveLength(1)
  expect(rows[0].label).toContain('NUM00028')
})
