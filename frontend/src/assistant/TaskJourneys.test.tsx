import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Profile } from '../types'
import { apiClient } from '../services/api'
import { dataChanged, TabContext } from '../workspace/refresh'
import { respond } from './conversation'
import type { Work, Reference } from './domain/conversation'
import type { Bridge, TurnBridge } from './native'
import { nextContext } from './workContext'
import Queries, { type ConversationMemory } from './Queries'

const id = 'a'.repeat(24)
const other = 'b'.repeat(24)
const profile = { id, type: 'company', name: 'Perfil sintético', defaultCurrency: 'EUR' } as Profile
const original = apiClient.defaults.adapter
const hotel = { id: '1'.repeat(24), profileId: id, name: 'Hotel Faro, S.L.', taxId: 'DEMO-405', email: 'oculto@example.test' }
const mill = { id: '2'.repeat(24), profileId: id, name: 'Molino Verde, S.A.', taxId: 'DEMO-610' }
const quote = 'Presupuesto para Faro de 3 horas de soporte a 50 €/h, válido 30 días'
const draft = { cliente: 'Faro', horas: 3, precioHora: 50, concepto: 'soporte', vencimientoDias: 30 }
const base = { periodo: 'all', estado: 'all', accion: 'total', anio: null, mes: null, cliente: '', minimo: null }
const sales = { ...base, cliente: 'Faro', anio: 2025, mes: 9, metrica: 'base' }
const sale = { id: '3'.repeat(24), number: 'PRIV-883', profileId: id, status: 'issued', issueDate: '2025-09-10',
  currency: 'EUR', subtotal: 567.89, grandTotal: 687.15, client: { name: 'Faro Antiguo', taxId: 'HIST-490' } }
const empty = { items: [], totals: [], ranking: [] }
const books = { revision: 1, config: { start: '2024-01-01' }, entries: [], pending: [], items: [], closed: [], accounts: {} }
const turn = vi.fn<TurnBridge>()
const command = vi.fn<Bridge>()
const close = vi.fn()
const writes = vi.fn()
const customer = (term: string, assign = true) => ({ mode: 'customer', term, assign })
const undo = { mode: 'budgets', edit: 'undo' }
const help = { mode: 'chat', text: 'Puedes consultar el perfil.' }

function journey(initial: Work = {}, clients = [hotel, mill]) {
  const sources: Record<string, unknown> = {
    '/clients': clients, '/budgets': [], '/invoice-schedules': [], '/accounting': books, '/invoices': [], '/contacts': [],
    '/bank-movements': { rows: [] }, '/expenses': { rows: [] }, '/reports/invoices': empty,
  }
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, config) => {
    if (config?.headers?.['X-Profile-Id'] !== id || !(path in sources)) throw Error('Lectura sin ámbito válido')
    return { data: sources[path] }
  })
  let work = initial
  async function ask(question: string, route: unknown, signal = new AbortController().signal) {
    turn.mockResolvedValueOnce(route)
    const reply = await respond(id, question, signal, { work, profile })
    work = nextContext(work, question, reply)
    return reply
  }
  const start = () => ask(quote, { mode: 'budgets' })
  const find = (term = 'Faro', assign = true) => ask('Busca ' + term, customer(term, assign))
  const resume = (target?: Reference) => ask('Retomemos', { mode: 'resume', target })
  const salesTask = () => ask('¿Cuánto facturé sin IVA a Faro en septiembre de 2025?', { mode: 'query' })
  const quarter = () => ask('¿Cómo vamos el primer trimestre de 2025?', { mode: 'accounting' })
  const read = (question: string) => ask(question, { mode: 'lookup' })
  return { ask, start, find, resume, salesTask, quarter, read, get, sources, get work() { return work } }
}

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 2, 15, 11))
  vi.resetAllMocks()
  apiClient.defaults.adapter = async config => { writes(config.method); throw Error('Solicitud inesperada') }
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true,
    assistantTurn: turn, assistant: command, assistantClose: close }
  command.mockImplementation(async (_id, _key, task) => task === 'draft' ? draft : task === 'query' ? sales : {})
})

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = original
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete window.invoicesDesktop
  expect(writes).not.toHaveBeenCalled()
})

it('recupera por separado el NIF del borrador, el de la búsqueda y el histórico de ventas', async () => {
  const j = journey()
  await j.start()
  await j.find()
  j.sources['/reports/invoices'] = { ...empty, items: [sale], totals: [{ currency: 'EUR', count: 1, amount: 567.89 }] }
  await j.salesTask()
  await j.find('Molino', false)
  const reads = j.get.mock.calls.length
  await j.resume('sales')
  expect(j.work.taxId).toBe(sale.client.taxId)
  await j.resume('draft')
  expect(j.work.taxId).toBe(hotel.taxId)
  await j.resume('customers')
  expect(j.work.taxId).toBe(mill.taxId)
  expect(j.get).toHaveBeenCalledTimes(reads)
  expect(JSON.stringify(turn.mock.calls)).not.toMatch(/DEMO-|HIST-|PRIV-|567.89|oculto@|Antiguo/)
})

it('retoma los filtros de venta archivados sin heredar el trimestre de otra consulta', async () => {
  const j = journey()
  await j.salesTask()
  await j.quarter()
  await j.resume('sales')
  await j.ask('¿Y en octubre?', { mode: 'query' })
  expect(j.get).toHaveBeenLastCalledWith('/reports/invoices', expect.objectContaining({
    params: expect.objectContaining({ client: 'Faro', from: '2025-10-01', to: '2025-10-31', metric: 'base' }),
  }))
  expect(j.work.quarter?.period).toBe('2025-Q1')
})

it('requiere concretar el IVA cuando ventas y trimestre están aparcados detrás del borrador', async () => {
  const j = journey()
  await j.salesTask()
  await j.quarter()
  await j.start()
  j.get.mockClear()
  expect(await j.ask('¿Y el IVA?', { mode: 'accounting' })).toMatchObject({ type: 'resume', text: expect.stringMatching(/tarea/) })
  expect(j.work.pending).toBe('task')
  expect(j.get).not.toHaveBeenCalled()
  await j.resume('quarter')
  await j.ask('¿Y el IVA?', { mode: 'accounting' })
  expect(j.work.quarter).toMatchObject({ metric: 'vat', period: '2025-Q1' })
  expect(j.get).toHaveBeenCalledTimes(1)
})

it('no inventa una tarea inexistente aunque el modelo elija banco', async () => {
  const j = journey()
  await j.start()
  await j.resume('bank')
  expect(j.work).toMatchObject({ pending: 'task', active: 'draft' })
  await j.resume()
  expect(j.work.pending).toBeUndefined()
  expect(j.get).not.toHaveBeenCalled()
})

it('devuelve los gastos pendientes después de recorrer banco y presupuestos sin confundir sus documentos', async () => {
  const j = journey()
  j.sources['/accounting'] = { ...books, pending: ['expense', 'bank'].map(kind => ({
    id: 'test-' + kind, kind, date: '2026-03-01', number: kind + '-01', total: 3402, currency: 'EUR',
  })) }
  await j.read('Gastos sin contabilizar')
  await j.read('Movimientos sin conciliar')
  await j.read('Presupuestos abiertos')
  await j.resume('expense')
  const result = await j.read('¿Y este mes?')
  expect(JSON.stringify(result)).toContain('expense-01')
  expect(JSON.stringify(result)).not.toContain('bank-01')
  expect(j.work.lists).toEqual(['expense', 'bank', 'budgets'])
})

it('un filtro de presupuestos vuelve a consultar sin reactivar la petición de asignar cliente', async () => {
  const j = journey()
  await j.start()
  await j.read('Presupuestos abiertos')
  await j.find('Estrella')
  await j.resume('budgets')
  const reply = await j.read('¿Y solo los aceptados?')
  expect(reply).toMatchObject({ type: 'lookup', result: { title: 'Presupuestos aceptados' } })
  expect(j.work.proposal?.draft.cliente).toBe('Faro')
  expect(j.work.taxId).toBeUndefined()
})

it('la lectura puntual de una factura desactiva la lista de banco sin borrar su referencia', async () => {
  const j = journey()
  await j.read('Movimientos sin conciliar')
  await j.read('Factura número 561')
  expect(j.work.pendingList).toBeUndefined()
  expect(j.work.lists).toEqual(['bank'])
  await j.resume('bank')
  expect(j.work.pendingList).toBe('bank')
  expect(j.get).toHaveBeenCalledTimes(2)
})

it('una rectificación de importe después de identificar al cliente se deshace sin perder la ficha', async () => {
  const j = journey()
  await j.start()
  await j.find()
  await j.ask('4 horas', { mode: 'budgets' })
  await j.read('Presupuestos enviados')
  await j.ask('Deshaz la última corrección', undo)
  expect(j.work.proposal?.draft).toMatchObject({ horas: 3, sourceTaxId: hotel.taxId })
  await j.ask('Un paso más', undo)
  expect(j.work.proposal?.draft).toMatchObject({ horas: 3, cliente: 'Faro' })
  expect(j.work.proposal?.draft.sourceTaxId).toBeUndefined()
  expect(j.work.lists).toEqual(['budgets'])
})

it('un deshacer de otro tipo de documento deja intacta la última edición', async () => {
  const j = journey()
  await j.start()
  await j.ask('4 horas', { mode: 'budgets' })
  const before = j.work
  await expect(j.ask('Deshaz el cambio de la factura', { mode: 'invoices', edit: 'undo' })).rejects.toThrow()
  expect(j.work).toBe(before)
  await j.ask('Deshaz el del presupuesto', undo)
  expect(j.work.proposal?.draft.horas).toBe(3)
})

it('deshace por separado una edición de la segunda línea y la identificación del cliente', async () => {
  const j = journey()
  await j.start()
  await j.ask('Añade otra línea de 2 horas de diseño a 40 €/h', { mode: 'budgets' })
  await j.find()
  await j.ask('Línea 2, tarifa 35,50', { mode: 'budgets' })
  expect(j.work.proposal?.draft.lines?.[1].precioHora).toBe(35.5)
  await j.ask('Atrás', undo)
  expect(j.work.proposal?.draft.lines?.[1].precioHora).toBe(40)
  expect(j.work.proposal?.draft.sourceTaxId).toBe(hotel.taxId)
  await j.ask('Atrás', undo)
  expect(j.work.proposal?.draft.lines).toHaveLength(2)
  expect(j.work.proposal?.draft.sourceTaxId).toBeUndefined()
})

it('no incorpora identificadores ni líneas sugeridas fuera del esquema del modelo', async () => {
  const j = journey()
  command.mockResolvedValueOnce({ ...draft, sourceTaxId: hotel.taxId, lines: [{ precioHora: 900 }], repeat: {}, schedule: {} })
  await j.start()
  await j.ask('Recuérdamelo', { mode: 'recap' })
  expect(j.work.proposal?.draft).toEqual({ ...draft, prompt: quote })
  expect(turn.mock.calls[turn.mock.calls.length - 1][7]?.customer).toBe('unverified')
  expect(j.get).not.toHaveBeenCalled()
})

it('un resultado aproximado no da permiso para asignar el nombre de una segunda consulta', async () => {
  const j = journey()
  await j.start()
  const typo = await j.find('Htoel')
  expect(typo).toMatchObject({ type: 'lookup', search: { outcome: 'one', assign: false } })
  expect(typo).not.toHaveProperty('applied')
  await j.find('Hotel Faro', false)
  expect(j.work.active).toBe('customers')
  expect(j.work.proposal?.draft.cliente).toBe('Faro')
})

it('una homonimia seguida de una consulta de correo no reemplaza al destinatario', async () => {
  const j = journey({}, [hotel, { ...hotel, id: mill.id, taxId: mill.taxId, email: 'otra@example.test' }])
  await j.start()
  await j.find()
  expect(j.work.search?.outcome).toBe('many')
  await j.find(hotel.email, false)
  expect(j.work.taxId).toBe(hotel.taxId)
  expect(j.work.proposal?.draft.sourceTaxId).toBeUndefined()
  expect(j.work.undo).toBeUndefined()
})

it('una asignación fallida solo se reintenta tras volver expresamente a la búsqueda', async () => {
  const j = journey()
  await j.start()
  await j.find('Inexistente')
  await j.read('Presupuestos abiertos')
  await j.resume('customers')
  await j.find('Hotel Faro', false)
  expect(j.work.proposal?.draft.sourceTaxId).toBe(hotel.taxId)
  expect(j.work.search?.assign).toBe(false)
})

it('una asignación fallida no se hereda de fondo mientras está activa otra tarea', async () => {
  const j = journey()
  await j.start()
  await j.find('Inexistente')
  await j.read('Presupuestos abiertos')
  await j.find('Hotel Faro', false)
  expect(j.work.proposal?.draft.sourceTaxId).toBeUndefined()
  expect(j.work.search?.assign).toBe(false)
})

it('un pronombre en la tarea de borrador no recupera la ficha ajena consultada en otra tarea', async () => {
  const j = journey()
  await j.start()
  await j.find('Molino', false)
  await j.resume('draft')
  const response = await j.ask('Usa su nombre legal', customer(''))
  expect(response).toMatchObject({ type: 'lookup', applied: { draft: { sourceTaxId: hotel.taxId } } })
  expect(j.work.change).toBeUndefined()
})

it('un NIF duplicado fuera del resultado bloquea tanto la selección inicial como el reintento', async () => {
  const j = journey({}, [hotel, { ...mill, taxId: 'DEMO 405' }])
  await j.start()
  await j.find()
  await j.ask('Usa la ficha', customer(''))
  expect(j.work.selection).toBeUndefined()
  expect(j.work.proposal?.draft).toEqual({ ...draft, prompt: quote })
  expect(j.work.undo).toBeUndefined()
})

it('una corrección inventada del nombre tras una falta ortográfica no llega a la agenda', async () => {
  const j = journey()
  await j.start()
  await j.find('Molino', false)
  const before = j.work.proposal
  j.get.mockClear()
  expect(await j.ask('Busca Htoel', customer('Hotel'))).toMatchObject({ type: 'message' })
  expect(j.work.pending).toBe('question')
  expect(j.work.proposal).toBe(before)
  expect(j.get).not.toHaveBeenCalled()
})

it('una segunda búsqueda reemplaza la confirmación pendiente sin mover sus precios', async () => {
  const j = journey()
  await j.start()
  await j.find()
  const before = j.work.proposal
  await j.find('Molino')
  expect(j.work.change?.sourceTaxId).toBe(mill.taxId)
  await j.ask('¿Qué puedes hacer?', help)
  expect(j.work.change?.sourceTaxId).toBe(mill.taxId)
  await j.find('Faro', false)
  expect(j.work.change).toBeUndefined()
  expect(j.work.proposal).toBe(before)
  expect(JSON.stringify(turn.mock.calls)).not.toContain(mill.taxId)
})

it('tras una lectura fallida conserva el filtro de la última venta válida y su periodo', async () => {
  const j = journey()
  await j.salesTask()
  const before = j.work
  j.sources['/reports/invoices'] = { ...empty, items: [{ ...sale, profileId: other }] }
  await expect(j.ask('¿Y en octubre?', { mode: 'query' })).rejects.toThrow()
  expect(j.work).toBe(before)
  j.sources['/reports/invoices'] = empty
  await j.ask('¿Y en noviembre?', { mode: 'query' })
  expect(j.work.report?.reference.resolved.from).toBe('2025-11-01')
  expect(JSON.stringify(turn.mock.calls[2][4])).not.toContain('octubre')
})

it('una referencia de ventas de otro perfil no se reinterpreta con el perfil abierto', async () => {
  const j = journey()
  await j.salesTask()
  j.get.mockClear()
  turn.mockResolvedValueOnce({ mode: 'query' })
  await expect(respond(other, '¿Y en octubre?', new AbortController().signal,
    { work: j.work, profile: { ...profile, id: other } })).rejects.toThrow(/perfil/i)
  expect(j.get).not.toHaveBeenCalled()
})

it('al cancelar una búsqueda ya iniciada no sustituye la ficha verificada aunque la respuesta llegue tarde', async () => {
  const j = journey()
  await j.start()
  await j.find()
  const before = j.work
  const stop = new AbortController()
  let finish!: (x: { data: unknown }) => void
  j.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = j.ask('Busca Molino', customer('Molino'), stop.signal)
  await waitFor(() => expect(finish).toBeDefined())
  stop.abort()
  finish({ data: [mill] })
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(j.work).toBe(before)
  expect(j.work.change).toBeUndefined()
})

it('un turno de conversación no extrae el borrador ni el mensaje de error del directorio', async () => {
  const j = journey()
  await j.start()
  await j.find()
  j.get.mockRejectedValueOnce(Error('RUTA-INTERNA-94750'))
  await expect(j.find('Molino')).rejects.toThrow()
  await j.ask('hola', help)
  const sent = JSON.stringify(turn.mock.calls[3].slice(4))
  expect(sent).not.toMatch(/Hotel Faro, S.L.|DEMO-|oculto@|RUTA-INTERNA|Molino/)
  expect(j.work.proposal?.draft.sourceTaxId).toBe(hotel.taxId)
})

function chat() {
  const j = journey()
  const review = vi.fn()
  const memory: { current: ConversationMemory | undefined } = { current: undefined }
  const view = (active: boolean) => <MemoryRouter><TabContext.Provider value={{ active, report: vi.fn() }}>
    <Queries profileId={id} memory={memory} chat={{ profile, review }} />
  </TabContext.Provider></MemoryRouter>
  const mounted = render(view(true))
  async function say(question: string, route: unknown) {
    turn.mockResolvedValueOnce(route)
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: question } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await screen.findByRole('button', { name: 'Enviar' })
  }
  async function open(term: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: term } })
  }
  return { j, review, memory, say, open, start: () => say(quote, { mode: 'budgets' }),
    toggle: (active: boolean) => mounted.rerender(view(active)) }
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

it('usar una coincidencia aproximada del buscador requiere pulsar Elegir y admite deshacer', async () => {
  const c = chat()
  await c.start()
  await c.open('Htoel')
  const pick = await screen.findByRole('button', { name: 'Elegir cliente' })
  expect(c.memory.current?.context.proposal?.draft.sourceTaxId).toBeUndefined()
  fireEvent.click(pick)
  expect(screen.getByLabelText('Borrador actual').textContent).toContain(hotel.taxId)
  click('Deshacer último cambio')
  expect(screen.getByLabelText('Borrador actual').textContent).not.toContain(hotel.taxId)
  expect(c.review).not.toHaveBeenCalled()
  expect(turn).toHaveBeenCalledTimes(1)
})

it('al elegir otro cliente en el buscador y mantener el original, deshacer vuelve a la edición anterior', async () => {
  const c = chat()
  await c.start()
  await c.say('4 horas', { mode: 'budgets' })
  await c.open('Molino')
  fireEvent.click(await screen.findByRole('button', { name: 'Elegir cliente' }))
  expect(screen.queryByLabelText('Borrador actual')).toBeNull()
  click('Mantener cliente actual')
  click('Deshacer último cambio')
  click('Revisar presupuesto')
  expect(c.review).toHaveBeenCalledWith('budgets', expect.objectContaining({ cliente: 'Faro', horas: 3, vencimientoDias: 30 }))
})

it('conserva los conceptos tras una aclaración de destinatario pero reinicia la validez y el texto anterior', async () => {
  const c = chat()
  await c.start()
  await c.open('Molino')
  fireEvent.click(await screen.findByRole('button', { name: 'Elegir cliente' }))
  await c.say('¿Qué puedo conservar?', help)
  expect(turn.mock.calls[1][7]?.pending).toBe('customer')
  click('Conservar conceptos y precios')
  click('Revisar presupuesto')
  expect(c.review).toHaveBeenCalledWith('budgets', expect.objectContaining({
    cliente: mill.name, sourceTaxId: mill.taxId, horas: 3, precioHora: 50, vencimientoDias: null, prompt: '',
  }))
  expect(JSON.stringify(turn.mock.calls)).not.toContain(mill.name)
})

it('empezar sin conceptos no reutiliza la tarifa del antiguo cliente al retomar el borrador', async () => {
  const c = chat()
  await c.start()
  await c.say('Busca Molino', customer('Molino'))
  click('Empezar sin conceptos')
  await c.say('Presupuestos abiertos', { mode: 'lookup' })
  fireEvent.click(within(screen.getByRole('group', { name: 'Retomar tarea' })).getByText('Borrador'))
  expect(c.memory.current?.context.proposal?.draft).toMatchObject({
    cliente: mill.name, sourceTaxId: mill.taxId, concepto: '', horas: null, precioHora: null, vencimientoDias: null,
  })
  expect(c.review).not.toHaveBeenCalled()
})

it('si cambian los datos desde otra pestaña invalida la tarjeta y el buscador abierto sin perder el borrador', async () => {
  const c = chat()
  await c.start()
  await c.say('Busca Molino', customer('Molino', false))
  await c.open('Hotel')
  await screen.findByText(hotel.name)
  const count = c.j.get.mock.calls.length
  c.toggle(false)
  dataChanged()
  c.toggle(true)
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.queryByText(mill.name)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Elegir cliente' })).toBeNull()
  expect(c.memory.current?.context.proposal?.draft.cliente).toBe('Faro')
  expect(c.memory.current?.context.selection).toBeUndefined()
  expect(c.j.get).toHaveBeenCalledTimes(count)
})

it('rechaza la agenda de otro perfil sin conceder una selección desde un contacto homónimo', async () => {
  const c = chat()
  await c.start()
  c.j.sources['/clients'] = [{ ...hotel, profileId: other }]
  c.j.sources['/contacts'] = [{ ...mill, name: hotel.name }]
  await c.open('Hotel')
  await screen.findByRole('alert')
  expect(screen.getByText(hotel.name)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Elegir cliente' })).toBeNull()
  click('Cerrar buscador')
  expect(c.memory.current?.context.proposal?.draft.sourceTaxId).toBeUndefined()
})

it('limpiar con una confirmación pendiente elimina el historial de cambios y cualquier selección retenida', async () => {
  const c = chat()
  await c.start()
  await c.say('Busca Faro', customer('Faro'))
  await c.say('Busca Molino', customer('Molino'))
  expect(c.memory.current?.context.change?.sourceTaxId).toBe(mill.taxId)
  click('Limpiar conversación')
  expect(c.memory.current).toEqual({ context: {}, history: [], question: '' })
  await c.say('Sigamos', { mode: 'resume' })
  expect(turn.mock.calls[3][4]).toEqual([])
  expect(turn.mock.calls[3][7]).toBeUndefined()
  expect(screen.queryByLabelText('Borrador actual')).toBeNull()
  expect(c.review).not.toHaveBeenCalled()
})

it('retoma el informe sin releer filas y mantiene el presupuesto al consultar otro año', async () => {
  const j = journey()
  await j.start()
  const first = await j.ask('Concentración de clientes de 2025', { mode: 'finance', topic: 'customers', year: 2025 })
  expect(first).toMatchObject({ type: 'lookup', result: { title: 'Concentración de clientes' } })
  await j.resume('draft')
  await j.resume('finance')
  expect(j.get).toHaveBeenCalledTimes(1)
  await j.ask('¿Y en 2024?', { mode: 'finance', topic: 'customers', year: 2024 })
  expect(turn.mock.calls[turn.mock.calls.length - 1]?.[7]).toMatchObject({ active: 'finance', finance: 'customers' })
  expect(j.get).toHaveBeenLastCalledWith('/reports/invoices', expect.objectContaining({
    params: { from: '2024-01-01', to: '2024-12-31' },
  }))
  expect(j.work.proposal?.draft.precioHora).toBe(50)
})

it('rechaza filtros de finanzas inválidos y no lee registros ante una aclaración', async () => {
  const j = journey()
  await expect(j.ask('Riesgo', { mode: 'finance', topic: 'risk', year: 2024 })).rejects.toThrow()
  await expect(j.ask('Cobros', { mode: 'finance', topic: 'cash', days: 42 })).rejects.toThrow()
  await j.ask('Gastos duplicados de marzo', { mode: 'clarify', text: '¿Qué año quieres consultar?' })
  expect(j.get).not.toHaveBeenCalled()
})

it('conserva el tipo de lista al precisar solo el estado aunque el modelo proponga ventas', async () => {
  const j = journey()
  await j.read('Presupuestos abiertos')
  const result = await j.ask('Ahora solo los aceptados', { mode: 'query' })
  expect(result).toMatchObject({ type: 'lookup', result: { title: 'Presupuestos aceptados' } })
  expect(j.get.mock.calls.map(call => call[0])).toEqual(['/budgets', '/budgets'])
})

it('verifica el nombre entre comillas incluso cuando el modelo propone localizar un documento', async () => {
  const j = journey()
  command.mockResolvedValueOnce({ ...base, accion: 'list', cliente: 'Mayo' })
  await j.read('Muéstrame las facturas de «Mayo»')
  expect(j.get).toHaveBeenLastCalledWith('/reports/invoices', expect.objectContaining({
    params: expect.objectContaining({ client: 'Mayo', from: undefined, to: undefined }),
  }))
  command.mockResolvedValueOnce({ ...base, mes: 5 })
  await expect(j.read('Muéstrame las facturas de «Mayo»')).rejects.toThrow(/comillas/)
  expect(j.get).toHaveBeenCalledTimes(1)
})

it('mantiene la periodicidad aunque el modelo haya interpretado una factura puntual', async () => {
  const j = journey()
  command.mockResolvedValueOnce({ ...draft, cliente: 'Río Azul', horas: null, precioHora: 500, precioFijo: true,
    concepto: '', vencimientoDias: null })
  const result = await j.ask('Prepara una factura mensual de 500 euros para Río Azul cada día 1', { mode: 'invoices' })
  expect(result).toMatchObject({ kind: 'invoice-schedules', draft: { schedule: {
    interval: 1, frequency: 'monthly', servicePrice: 500, startDate: '2026-04-01',
  } } })
})

it('un plazo en palabras modifica la factura tras una interrupción de ayuda', async () => {
  const j = journey()
  await j.ask('Factura cuatro horas de diseño a 35 €/h a Río Azul', { mode: 'invoices' })
  await j.ask('¿Qué es una fecha de vencimiento?', help)
  expect(await j.ask('Ponle diez días', help)).toMatchObject({ kind: 'invoices', draft: { vencimientoDias: 10 } })
  expect(j.get).not.toHaveBeenCalled()
})

it('compara años naturales desde el chat sin que el modelo reciba datos contables', async () => {
  const { comparisonYears } = await import('./comparison')
  expect(comparisonYears('Compara este año con el pasado', 2026)).toEqual({ baseYear: 2025, comparedYear: 2026 })
})
