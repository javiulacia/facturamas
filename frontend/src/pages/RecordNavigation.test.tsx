import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import App from '../App'
import { apiClient, setStoredActiveProfileId } from '../services/api'
import { newLine } from '../utils/billing'

vi.mock('../components/UpdateNotice', () => ({ default: () => null }))

const profile = { id: 'a'.repeat(24), name: 'Perfil de prueba', type: 'company', isDefault: true }
const client = {
  id: 'b'.repeat(24), name: 'Estudio Norte', taxId: 'B12345678', address: 'Calle Uno',
  city: 'Madrid', postalCode: '28001', country: 'España',
}
const schedule = {
  id: 'c'.repeat(24), name: 'Cuota mensual', client, active: true, interval: 1, frequency: 'monthly',
  startDate: '2026-01-01', nextRunDate: '2027-01-01', dueDays: 30, billingUnit: 'hours',
  status: 'issued', currency: 'EUR', lines: [{ ...newLine(null), description: 'Soporte', unitPrice: 40, withholding: 0 }],
}
const sections = [
  { path: '/clients', create: 'Nuevo cliente', record: client },
  { path: '/contacts', create: 'Nuevo contacto', record: { id: 'd'.repeat(24), name: 'Ana García' } },
  { path: '/invoice-schedules', create: 'Nueva programación', record: schedule },
]

const adapter = apiClient.defaults.adapter
const scrollIntoView = Element.prototype.scrollIntoView
beforeAll(() => {
  // The actual tab strip uses both APIs, which jsdom doesn't implement.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView
  vi.unstubAllGlobals()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  apiClient.defaults.adapter = adapter
  setStoredActiveProfileId('')
  history.replaceState(null, '', '/')
})

function openList({ path, record }: typeof sections[number], failRead = false) {
  const writes = vi.fn()
  const detail = path + '/' + record.id
  apiClient.defaults.adapter = async config => {
    const { method, url } = config
    let data
    if (method === 'get' && url === '/profiles') data = [profile]
    else if (method === 'post' && url === '/invoice-schedules/generate-due') data = {}
    else if (method === 'get' && url === path) data = [record]
    else if (method === 'post' && url === path) {
      const payload = JSON.parse(config.data)
      writes(payload)
      record = { ...payload, id: 'e'.repeat(24) }
      data = record
    }
    else if (method === 'get' && url === '/clients') data = [client]
    else if (method === 'get' && url === detail && !failRead) data = record
    else if (method === 'put' && url === detail) {
      const payload = JSON.parse(config.data)
      writes(payload)
      record = { ...record, ...payload }
      data = record
    } else throw Error('Petición no disponible')
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  history.replaceState(null, '', path)
  render(<App />)
  return writes
}

const pane = () => screen.getByRole('tabpanel')

test.each(sections)('$path abre el alta aparte y protege el borrador al cancelar', async section => {
  openList(section)
  const create = await screen.findByRole('button', { name: section.create })
  const list = pane()
  expect(list.querySelector('form')).toBeNull()
  fireEvent.click(create)
  await screen.findByRole('button', { name: 'Cancelar' })
  expect(pane()).not.toBe(list)
  expect(location.pathname).toBe(section.path + '/new')
  expect(within(pane()).queryByTitle('Editar')).toBeNull()
  fireEvent.change(pane().querySelector('input[name="name"]')!, { target: { value: 'Borrador' } })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.getByDisplayValue('Borrador')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(pane()).toBe(list)
  expect(screen.getAllByRole('tab')).toHaveLength(1)
})

test.each(sections)('$path actualiza el listado filtrado tras guardar una edición', async section => {
  const writes = openList(section)
  const filter = await screen.findByRole('searchbox')
  fireEvent.change(filter, { target: { value: section.record.name } })
  fireEvent.click(await within(pane()).findByTitle('Editar'))
  const save = await screen.findByRole('button', { name: 'Guardar cambios' })
  const name = within(pane()).getByDisplayValue(section.record.name)
  expect(location.pathname).toBe(section.path + '/' + section.record.id + '/edit')
  const updated = section.record.name + ' II'
  fireEvent.change(name, { target: { value: updated } })
  fireEvent.click(save)
  await screen.findByRole('link', { name: updated })
  expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: updated }))
  if (section.path === '/invoice-schedules') expect(writes.mock.calls[0][0]).not.toHaveProperty('nextRunDate')
  expect(location.pathname).toBe(section.path)
  expect(screen.getAllByRole('tab')).toHaveLength(1)
  expect(screen.getByRole('searchbox')).toHaveProperty('value', section.record.name)
})

test.each(sections)('$path no permite sobrescribir una ficha que no se pudo cargar', async section => {
  openList(section, true)
  fireEvent.click(await screen.findByTitle('Editar'))
  await screen.findByRole('button', { name: 'Reintentar' })
  expect(pane().querySelector('form')).toBeNull()
})

test('una programación nueva permite corregir un envío incompleto y seleccionar un cliente', async () => {
  const writes = openList(sections[2])
  fireEvent.click(await screen.findByRole('button', { name: 'Nueva programación' }))
  const save = await screen.findByRole('button', { name: 'Crear programación' })
  fireEvent.click(save)
  await screen.findByRole('alert')
  expect(writes).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(/^Nombre de la programación/), { target: { value: 'Plan anual' } })
  fireEvent.change(screen.getByPlaceholderText('Busca un cliente guardado'), { target: { value: 'Estudio' } })
  fireEvent.click(await screen.findByRole('button', { name: /Estudio Norte/ }))
  fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Asesoría' } })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(save)
  await screen.findByRole('link', { name: 'Plan anual' })
  expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    client: expect.objectContaining({ id: client.id }), active: false, name: 'Plan anual',
  }))
})

test('el menú de una pestaña inactiva cierra solo las de su derecha y respeta los borradores', async () => {
  openList(sections[0])
  fireEvent.click(await screen.findByRole('button', { name: 'Nuevo cliente' }))
  await screen.findByRole('button', { name: 'Cancelar' })
  fireEvent.change(pane().querySelector('input[name="name"]')!, { target: { value: 'Borrador' } })
  fireEvent.click(screen.getByRole('link', { name: 'Contactos' }))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const draft = screen.getByRole('tab', { name: /Nuevo cliente/ })
  fireEvent.contextMenu(draft)
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Contactos')
  fireEvent.click(screen.getByRole('menuitem', { name: 'Cerrar a la derecha' }))
  expect(confirm).not.toHaveBeenCalled()
  expect(screen.getByRole('tab', { selected: true })).toBe(draft)
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  const clients = screen.getByRole('tab', { name: 'Clientes' })
  fireEvent.contextMenu(clients)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Cerrar todas' }))
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  expect(screen.getByDisplayValue('Borrador')).toBeTruthy()
  fireEvent.contextMenu(clients)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Cerrar todas' }))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('tab').textContent).toBe('Nueva pestaña')
  expect(screen.queryByRole('menu')).toBeNull()
})

test('deshabilita cerrar a la derecha en la última pestaña y permite salir del menú', async () => {
  openList(sections[0])
  const tab = await screen.findByRole('tab', { name: 'Clientes' })
  fireEvent.keyDown(tab, { key: 'F10', shiftKey: true })
  expect((screen.getByRole('menuitem', { name: 'Cerrar a la derecha' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Cerrar todas' }))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(tab)
  fireEvent.contextMenu(tab)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.getByRole('tab')).toBe(tab)
})
