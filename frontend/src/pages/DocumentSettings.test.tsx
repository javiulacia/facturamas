import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import type { DocumentBridge, DocumentSettingsView } from '../types/documents'
import { TabContext } from '../workspace/refresh'
import DocumentSettings from './DocumentSettings'
import Settings from './Settings'

const profileId = 'a'.repeat(24)
const local = '~/Library/Application Support/Facturamas/Documentos/Gastos/Perfil-' + profileId
const icloud = 'iCloud Drive/Facturamas/Gastos/Perfil-' + profileId
const choice = { selection: 'token-del-selector', folder: 'iCloud Drive/Contabilidad/Perfil-' + profileId }
const initial: DocumentSettingsView = {
  destination: 'local', folder: local, defaultFolders: { local, icloud },
  custom: false, cloudAvailable: true, requiresSelection: false, revision: 1,
}
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.unstubAllGlobals()
})

function bridge(overrides: Partial<DocumentSettingsView> = {}) {
  const view = { ...initial, ...overrides }
  return {
    get: vi.fn<DocumentBridge['get']>().mockResolvedValue(view),
    choose: vi.fn<DocumentBridge['choose']>().mockResolvedValue(choice),
    reveal: vi.fn<DocumentBridge['reveal']>().mockResolvedValue(),
    copy: vi.fn<DocumentBridge['copy']>().mockResolvedValue(),
    save: vi.fn<DocumentBridge['save']>(async (_, { destination, revision, selection }) => ({
      ...view, destination, revision: revision + 1, custom: !!selection,
      folder: selection ? choice.folder : initial.defaultFolders[destination],
    })),
  }
}

function mount(api = bridge()) {
  const onDirty = vi.fn()
  render(<DocumentSettings api={api} profileId={profileId} visible onDirty={onDirty} />)
  return { api, onDirty }
}

const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const click = (name: string | RegExp) => fireEvent.click(button(name))

it('integra la carpeta en Gestión de datos y aísla los cambios sin guardar al cambiar de perfil', async () => {
  const first = { id: profileId, name: 'Empresa de prueba', type: 'company', taxId: 'DEMO' } as Profile
  const second = { ...first, id: 'b'.repeat(24), name: 'Otra empresa' }
  apiClient.defaults.adapter = async config => ({ data: first, status: 200, statusText: 'OK', headers: {}, config })
  const report = vi.fn()
  const page = (profile: Profile) => <TabContext.Provider value={{ active: true, report }}>
    <MemoryRouter><Settings activeProfile={profile} onProfileUpdated={vi.fn()} /></MemoryRouter>
  </TabContext.Provider>
  const { rerender } = render(page(first))
  await screen.findByDisplayValue(first.name)
  click('Gestión de datos')
  expect(screen.queryByText('Justificantes de gastos')).toBeNull()
  click('Perfil y facturación')
  const api = bridge()
  vi.stubGlobal('invoicesDesktop', { documents: api })
  rerender(page(first))
  expect(api.get).not.toHaveBeenCalled()
  click('Gestión de datos')
  await screen.findByText(local)
  expect(api.get).toHaveBeenLastCalledWith(profileId)
  fireEvent.click(radio('iCloud Drive'))
  expect(report).toHaveBeenLastCalledWith(true, undefined)
  click('Perfil y facturación')
  click(/^Gestión de datos/)
  expect(radio('iCloud Drive').checked).toBe(true)
  expect(screen.getByText(icloud)).toBeTruthy()
  const otherFolder = local.replace(profileId, second.id)
  api.get.mockResolvedValueOnce({ ...initial, folder: otherFolder })
  rerender(page(second))
  await screen.findByText(otherFolder)
  expect(api.get).toHaveBeenLastCalledWith(second.id)
  expect(report).toHaveBeenLastCalledWith(false, undefined)
  expect(screen.queryByText(icloud)).toBeNull()
  expect(api.save).not.toHaveBeenCalled()
})

it('presenta la ruta local y guarda la ruta predeterminada de iCloud solo al confirmar', async () => {
  const { api, onDirty } = mount()
  await screen.findByText(local)
  expect(radio('Disco local').checked).toBe(true)
  expect(button('Guardar ubicación').disabled).toBe(true)
  click('Mostrar en Finder')
  await waitFor(() => expect(button('Mostrar en Finder').disabled).toBe(false))
  expect(api.reveal).toHaveBeenCalledWith(profileId)
  fireEvent.click(radio('iCloud Drive'))
  expect(screen.getByText(icloud)).toBeTruthy()
  expect(screen.queryByText('Mostrar en Finder')).toBeNull()
  expect(onDirty).toHaveBeenLastCalledWith(true)
  expect(api.save).not.toHaveBeenCalled()
  click('Guardar ubicación')
  await screen.findByText('Ubicación de los justificantes guardada.')
  expect(api.save).toHaveBeenCalledWith(profileId, { destination: 'icloud', revision: 1 })
  expect(onDirty).toHaveBeenLastCalledWith(false)
  expect(api.copy).not.toHaveBeenCalled()
})

it('distingue la cancelación, la autorización nativa y la vuelta a la ruta predeterminada', async () => {
  const { api } = mount(bridge({ destination: 'icloud', folder: icloud }))
  await screen.findByText(icloud)
  api.choose.mockResolvedValueOnce(null)
  click('Cambiar carpeta…')
  await waitFor(() => expect(button('Cambiar carpeta…').disabled).toBe(false))
  expect(button('Guardar ubicación').disabled).toBe(true)
  click('Cambiar carpeta…')
  await screen.findByText(choice.folder)
  expect(api.choose).toHaveBeenLastCalledWith(profileId, 'icloud')
  click('Guardar ubicación')
  await screen.findByText('Ubicación de los justificantes guardada.')
  expect(api.save.mock.calls[0]).toEqual([profileId, { destination: 'icloud', revision: 1, selection: choice.selection }])
  click('Usar carpeta predeterminada')
  expect(screen.getByText(icloud)).toBeTruthy()
  click('Descartar cambios')
  expect(screen.getByText(choice.folder)).toBeTruthy()
  click('Usar carpeta predeterminada')
  click('Guardar ubicación')
  await screen.findByText('Ubicación de los justificantes guardada.')
  expect(api.save.mock.calls[1]).toEqual([profileId, { destination: 'icloud', revision: 2 }])
})

it('no cambia de destino si iCloud falla y permite comprobar de nuevo la disponibilidad', async () => {
  const { api } = mount(bridge({ destination: 'icloud', folder: icloud, cloudAvailable: false }))
  await screen.findByText(icloud)
  expect(radio('iCloud Drive').checked).toBe(true)
  expect(radio('iCloud Drive').disabled).toBe(true)
  expect(button('Cambiar carpeta…').disabled).toBe(true)
  api.get.mockResolvedValueOnce({ ...initial, destination: 'icloud', folder: icloud })
  click('Volver a comprobar')
  await waitFor(() => expect(radio('iCloud Drive').disabled).toBe(false))
  fireEvent.click(radio('Disco local'))
  expect(screen.getByText(local)).toBeTruthy()
  api.save.mockRejectedValueOnce(Error('No se pudo crear la carpeta.'))
  click('Guardar ubicación')
  expect((await screen.findByRole('alert')).textContent).toBe('No se pudo crear la carpeta.')
  click('Descartar cambios')
  expect(screen.getByText(icloud)).toBeTruthy()
})

it('exige una selección explícita de iCloud en la edición de la tienda e invalida permisos temporales al bloquear', async () => {
  const { api } = mount(bridge({ requiresSelection: true, cloudAvailable: false }))
  await screen.findByText(local)
  fireEvent.click(radio('iCloud Drive'))
  expect(button('Guardar ubicación').disabled).toBe(true)
  expect(screen.queryByText(icloud)).toBeNull()
  click('Elegir carpeta…')
  await screen.findByText(choice.folder)
  expect(screen.queryByText('Usar carpeta predeterminada')).toBeNull()
  await act(async () => { window.dispatchEvent(new Event('facturamas:unlocked')) })
  expect(screen.getByText(local)).toBeTruthy()
  expect(button('Guardar ubicación').disabled).toBe(true)
  fireEvent.click(radio('iCloud Drive'))
  click('Elegir carpeta…')
  await screen.findByText(choice.folder)
  click('Guardar ubicación')
  await screen.findByText('Ubicación de los justificantes guardada.')
  expect(api.save).toHaveBeenCalledWith(profileId, { destination: 'icloud', revision: 1, selection: choice.selection })
})

it('permite reintentar una lectura fallida y descarta rutas obsoletas de otra pestaña', async () => {
  const api = bridge()
  api.get.mockRejectedValueOnce(Error('unavailable'))
  mount(api)
  await screen.findByRole('alert')
  click('Reintentar')
  await screen.findByText(local)
  fireEvent.click(radio('iCloud Drive'))
  api.get.mockResolvedValueOnce({ ...initial, revision: 2, custom: true, folder: '~/Gastos/Perfil-' + profileId })
  await act(async () => { window.dispatchEvent(new Event('facturamas:unlocked')) })
  expect(button('Guardar ubicación').disabled).toBe(true)
  expect(screen.getByText('~/Gastos/Perfil-' + profileId)).toBeTruthy()
})

it('un permiso caducado requiere volver a autorizar iCloud y un ajuste obsoleto deja actualizar la revisión', async () => {
  const { api } = mount(bridge({ destination: 'icloud', folder: choice.folder, custom: true,
    requiresSelection: true, cloudAvailable: false }))
  await screen.findByText(choice.folder)
  expect(screen.getByRole('alert').textContent).toContain('renovar el permiso')
  expect(button('Mostrar en Finder').disabled).toBe(true)
  click('Cambiar carpeta…')
  await waitFor(() => expect(button('Guardar ubicación').disabled).toBe(false))
  api.save.mockRejectedValueOnce(Error('La ubicación ha cambiado.'))
  click('Guardar ubicación')
  await screen.findByText('La ubicación ha cambiado.')
  api.get.mockResolvedValueOnce({ ...initial, revision: 3 })
  click('Actualizar ubicación')
  await screen.findByText(local)
  expect(button('Guardar ubicación').disabled).toBe(true)
})
