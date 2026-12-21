import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import Settings from './Settings'

const profile = { id: 'a'.repeat(24), name: 'Empresa Norte', taxId: 'DEMO', type: 'company' } as Profile
const other = { ...profile, id: 'b'.repeat(24), name: 'Empresa Sur' }
const actions = [
  ['Eliminar facturas', '/settings/reset-invoices'],
  ['Eliminar clientes', '/settings/reset-clients'],
  ['Eliminar contactos', '/settings/reset-contacts'],
] as const
const adapter = apiClient.defaults.adapter
const headers = apiClient.defaults.headers.common
const originalProfile = headers['X-Profile-Id']

// jsdom exposes the dialog element but does not implement modal open/close.
const dialogs = HTMLDialogElement.prototype
const needsModal = !dialogs.showModal
beforeAll(() => {
  if (!needsModal) return
  dialogs.showModal = function () { this.open = true }
  dialogs.close = function () { this.open = false }
})
afterAll(() => {
  if (!needsModal) return
  Reflect.deleteProperty(dialogs, 'showModal')
  Reflect.deleteProperty(dialogs, 'close')
})
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  if (originalProfile === undefined) delete headers['X-Profile-Id']
  else headers['X-Profile-Id'] = originalProfile
  vi.unstubAllGlobals()
})

async function setup() {
  const write = vi.fn(async (_method: string | undefined, _url: string | undefined, _profile: unknown) => {})
  const locks = new Set<() => void>()
  vi.stubGlobal('invoicesDesktop', {
    security: { onLock(listener: () => void) {
      locks.add(listener)
      return () => locks.delete(listener)
    } },
  })
  // The actual request must target the profile named in the dialog, even if
  // a different profile has been selected elsewhere since opening the tab.
  headers['X-Profile-Id'] = other.id
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') await write(config.method, config.url, config.headers.get('X-Profile-Id'))
    return { data: config.url === '/settings' ? profile : {}, status: 200, statusText: 'OK', headers: {}, config }
  }
  const view = (activeProfile: Profile) =>
    <MemoryRouter><Settings activeProfile={activeProfile} onProfileUpdated={vi.fn()} /></MemoryRouter>
  const { rerender } = render(view(profile))
  await screen.findByDisplayValue(profile.name)
  fireEvent.click(screen.getByRole('button', { name: 'Gestión de datos' }))
  return {
    write,
    lock: () => act(() => { locks.forEach(listener => listener()) }),
    changeProfile: () => rerender(view(other)),
  }
}

function open(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  const dialog = screen.getByRole('dialog')
  const field = within(dialog).getByLabelText(/ELIMINAR/)
  const confirm = within(dialog).getByRole('button', { name })
  const enter = (value: string) => fireEvent.change(field, { target: { value } })
  return { dialog, field, confirm, enter }
}

it('ofrece hacer una copia antes del borrado y retira la sincronización de agenda', async () => {
  const { write } = await setup()
  expect(screen.getByRole('heading', { name: 'Eliminar datos' })).toBeTruthy()
  expect(screen.queryByText(/Sincronizar la agenda|Sincronizar clientes y contactos/i)).toBeNull()
  const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' })
  const panel = screen.getByRole('region', { name: 'Eliminar datos' })
  fireEvent.click(within(panel).getByRole('button', { name: 'Copias de seguridad' }))
  expect(within(nav).getByRole('button', { name: 'Copias de seguridad' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'Descargar copia del perfil' })).toBeTruthy()
  expect(write).not.toHaveBeenCalled()
})

it.each(actions)('%s exige la palabra exacta y envía un único POST al perfil mostrado', async (name, path) => {
  const { write } = await setup()
  const { dialog, field, confirm, enter } = open(name)
  expect(dialog.textContent).toContain(profile.name)
  expect(dialog.textContent).not.toContain(other.name)
  expect(field).toHaveProperty('value', '')
  expect(confirm).toHaveProperty('disabled', true)
  for (const text of ['eliminar', 'ELIMINA', ' ELIMINAR', 'ELIMINAR ', 'ELIMINAR!']) {
    enter(text)
    expect(confirm).toHaveProperty('disabled', true)
  }
  enter('ELIMINAR')
  expect(confirm).toHaveProperty('disabled', false)
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith('post', path, profile.id))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect((await screen.findByRole('status')).textContent).toContain(profile.name)
})

it.each(actions)('%s olvida la autorización al cancelar, al pulsar Escape y al bloquear la app', async name => {
  const { write, lock } = await setup()
  for (const cancel of ['button', 'escape', 'lock']) {
    const { dialog, field, confirm, enter } = open(name)
    expect(field).toHaveProperty('value', '')
    expect(confirm).toHaveProperty('disabled', true)
    enter('ELIMINAR')
    if (cancel === 'button') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    if (cancel === 'escape') fireEvent(dialog, new Event('cancel', { cancelable: true }))
    if (cancel === 'lock') lock()
    expect(screen.queryByRole('dialog')).toBeNull()
  }
  expect(write).not.toHaveBeenCalled()
})

it('descarta el diálogo al cambiar de perfil y no reutiliza la palabra escrita', async () => {
  const { write, changeProfile } = await setup()
  open('Eliminar clientes').enter('ELIMINAR')
  changeProfile()
  expect(screen.queryByRole('dialog')).toBeNull()
  const { dialog, field, confirm } = open('Eliminar clientes')
  expect(dialog.textContent).toContain(other.name)
  expect(field).toHaveProperty('value', '')
  expect(confirm).toHaveProperty('disabled', true)
  expect(write).not.toHaveBeenCalled()
})

it('impide un envío doble mientras la primera petición sigue pendiente', async () => {
  const { write } = await setup()
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  write.mockReturnValueOnce(pending)
  const { confirm, enter } = open('Eliminar contactos')
  enter('ELIMINAR')
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  for (const name of ['Eliminando…', 'Eliminar facturas', 'Eliminar clientes']) {
    expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true)
  }
  await act(async () => finish())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(write).toHaveBeenCalledOnce()
})

it('muestra el motivo de un rechazo del servicio sin reintentar el borrado', async () => {
  const { write } = await setup()
  const message = 'Hay facturas vinculadas a la contabilidad.'
  write.mockRejectedValueOnce({ isAxiosError: true, response: { data: { error: message } } })
  const { confirm, enter } = open('Eliminar facturas')
  enter('ELIMINAR')
  fireEvent.click(confirm)
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(open('Eliminar facturas').field).toHaveProperty('value', '')
  expect(write).toHaveBeenCalledOnce()
})
