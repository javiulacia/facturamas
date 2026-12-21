import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import type { SecurityBridge, SecurityChange, SecurityView } from '../types/security'
import { TabContext } from '../workspace/refresh'
import SecuritySettings from './SecuritySettings'
import Settings from './Settings'

const defaults: SecurityView = {
  method: 'macos', touchID: true, onStartup: true, autoLock: true, minutes: 5, onSystemLock: true, revision: 1,
}
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.unstubAllGlobals()
})

function bridge(overrides: Partial<SecurityView> = {}) {
  const view = { ...defaults, ...overrides }
  const offChange = vi.fn()
  const offLock = vi.fn()
  const api = {
    get: vi.fn(async () => view),
    save: vi.fn(async ({ method, onStartup, autoLock, minutes, onSystemLock, revision }: SecurityChange) =>
      ({ ...view, method, onStartup, autoLock, minutes, onSystemLock, revision: revision + 1 })),
    lock: vi.fn(async () => {}),
    onChange: vi.fn<SecurityBridge['onChange']>(() => offChange),
    onLock: vi.fn<SecurityBridge['onLock']>(() => offLock),
  }
  return { api, offChange, offLock }
}

function mount(overrides?: Partial<SecurityView>) {
  const native = bridge(overrides)
  const onDirty = vi.fn()
  const form = (visible: boolean) => <SecuritySettings api={native.api} visible={visible} onDirty={onDirty} />
  const { rerender, unmount } = render(form(true))
  return { ...native, onDirty, unmount, show: (visible: boolean) => rerender(form(visible)) }
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const select = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
const save = () => click('Guardar seguridad')
function fill(value: string, confirmation = value) {
  const first = screen.getByLabelText(/^Nuev[ao] /) as HTMLInputElement
  const second = screen.getByLabelText(/^Confirmar /) as HTMLInputElement
  fireEvent.change(first, { target: { value } })
  fireEvent.change(second, { target: { value: confirmation } })
  return [first, second]
}

it('ofrece Seguridad solo con el puente nativo y conserva los ajustes pendientes sin guardar el PIN al cambiar de sección', async () => {
  const profile = { id: 'a'.repeat(24), name: 'Empresa de prueba', type: 'company', taxId: 'DEMO' } as Profile
  apiClient.defaults.adapter = async config => ({ data: profile, status: 200, statusText: 'OK', headers: {}, config })
  const report = vi.fn()
  const page = () => <TabContext.Provider value={{ active: true, report }}>
    <MemoryRouter><Settings activeProfile={profile} onProfileUpdated={vi.fn()} /></MemoryRouter>
  </TabContext.Provider>
  const { rerender } = render(page())
  await screen.findByDisplayValue(profile.name)
  expect(screen.queryByRole('button', { name: 'Seguridad' })).toBeNull()
  const { api } = bridge()
  vi.stubGlobal('invoicesDesktop', { security: api })
  rerender(page())
  expect(api.get).not.toHaveBeenCalled()
  click('Seguridad')
  expect(screen.getByText(/Todos los perfiles de Facturamas/)).toBeTruthy()
  await screen.findByRole('radio', { name: 'Touch ID' })
  select('PIN de Facturamas')
  const fields = fill('012345')
  expect(report).toHaveBeenLastCalledWith(true, undefined)
  click('Perfil y facturación')
  expect(fields.map(item => item.value)).toEqual(['', ''])
  fireEvent.click(screen.getByRole('button', { name: /^Seguridad/ }))
  expect(screen.getByText(/vuelve a introducir/)).toBeTruthy()
  click('Descartar cambios')
  expect(report).toHaveBeenLastCalledWith(false, undefined)
  expect(api.save).not.toHaveBeenCalled()
})

it('permite ajustar cada bloqueo sin reemplazar el PIN guardado y respeta la disponibilidad de Touch ID', async () => {
  const { api, onDirty } = mount({ method: 'pin', touchID: false })
  await screen.findByRole('radio', { name: 'Contraseña de macOS' })
  expect(screen.queryByRole('radio', { name: 'Touch ID' })).toBeNull()
  expect(screen.queryByLabelText('Nuevo PIN')).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: /al iniciar/ }))
  expect(screen.getByText(/quedó bloqueada/)).toBeTruthy()
  fireEvent.click(screen.getByRole('switch', { name: /al suspender/ }))
  expect(screen.getAllByRole('option').map(option => (option as HTMLOptionElement).value)).toEqual(['1', '5', '10', '15', '30', '60'])
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '10' } })
  fireEvent.click(screen.getByRole('switch', { name: /inactividad/ }))
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByRole('note').textContent).toContain('manualmente')
  save()
  expect(api.save.mock.calls[0][0]).toStrictEqual({
    revision: 1, method: 'pin', autoLock: false, onStartup: false, onSystemLock: false, minutes: 10,
  })
  await screen.findByText('Configuración de seguridad guardada.')
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false))
  click('Cambiar PIN')
  fill('012345')
  save()
  expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2, method: 'pin', secret: '012345' }))
  await screen.findByText('Configuración de seguridad guardada.')
})

it('exige un PIN válido y confirmado, y lo borra antes de esperar la autorización', async () => {
  const { api } = mount()
  await screen.findByRole('radio', { name: 'Touch ID' })
  select('PIN de Facturamas')
  for (const invalid of ['12345', '01234a', '1234567890123']) {
    fill(invalid)
    save()
    expect(screen.getByRole('alert').textContent).toContain('6 a 12 dígitos')
  }
  fill('012345', '012346')
  save()
  expect(screen.getByRole('alert').textContent).toContain('no coinciden')
  expect(api.save).not.toHaveBeenCalled()
  api.save.mockRejectedValueOnce(new Error('Autorización cancelada.'))
  const fields = fill('012345')
  save()
  expect(fields.map(item => item.value)).toEqual(['', ''])
  expect(api.save).toHaveBeenCalledOnce()
  await screen.findByText('Autorización cancelada.')
  save()
  expect(api.save).toHaveBeenCalledOnce()
})

it('valida la longitud real de la contraseña, rechaza espacios solos y comprueba la confirmación', async () => {
  const { api } = mount()
  await screen.findByRole('radio', { name: 'Touch ID' })
  select('Contraseña de Facturamas')
  for (const invalid of [' '.repeat(10), '🔑'.repeat(9), 'a'.repeat(129)]) {
    fill(invalid)
    save()
    expect(screen.getByRole('alert').textContent).toContain('10 y 128 caracteres')
  }
  fill('una frase larga', 'otra frase larga')
  save()
  expect(screen.getByRole('alert').textContent).toContain('no coinciden')
  expect(api.save).not.toHaveBeenCalled()
  const secret = '🔑'.repeat(10)
  fill(secret)
  save()
  await screen.findByText('Configuración de seguridad guardada.')
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ method: 'password', secret }))
  select('Touch ID')
  save()
  expect(api.save.mock.calls[1][0]).not.toHaveProperty('secret')
  await screen.findByText('Configuración de seguridad guardada.')
})

it('borra ambos campos al ocultar, cambiar de método y bloquear, y retira los observadores al salir', async () => {
  const { api, offChange, offLock, show, unmount } = mount()
  await screen.findByRole('radio', { name: 'Touch ID' })
  select('PIN de Facturamas')
  let fields = fill('123456')
  show(false)
  expect(fields.map(item => item.value)).toEqual(['', ''])
  show(true)
  fields = fill('123456')
  act(() => api.onLock.mock.calls[0][0]())
  expect(fields.map(item => item.value)).toEqual(['', ''])
  fields = fill('123456')
  select('Contraseña de Facturamas')
  expect(fields.map(item => item.value)).toEqual(['', ''])
  fields = fill('una frase larga')
  click('Bloquear ahora')
  await waitFor(() => expect(api.lock).toHaveBeenCalledOnce())
  expect(fields.map(item => item.value)).toEqual(['', ''])
  expect(api.save).not.toHaveBeenCalled()
  fields = fill('una frase larga')
  unmount()
  expect(fields.map(item => item.value)).toEqual(['', ''])
  expect(offChange).toHaveBeenCalledOnce()
  expect(offLock).toHaveBeenCalledOnce()
})

it('permite recargar tras un fallo y descarta notificaciones de revisiones anteriores', async () => {
  const { api } = bridge()
  api.get.mockRejectedValueOnce(new Error())
  render(<SecuritySettings api={api} visible onDirty={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }))
  await screen.findByRole('radio', { name: 'Touch ID' })
  const update = api.onChange.mock.calls[0][0]
  act(() => update({ ...defaults, revision: 2, minutes: 60 }))
  act(() => update(defaults))
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('60')
  api.get.mockResolvedValueOnce({ ...defaults, revision: 3, minutes: 1 })
  fireEvent(window, new Event('facturamas:unlocked'))
  await waitFor(() => expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('1'))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '15' } })
  api.get.mockResolvedValueOnce({ ...defaults, revision: 3, minutes: 1, touchID: false })
  fireEvent(window, new Event('facturamas:unlocked'))
  await screen.findByRole('radio', { name: 'Contraseña de macOS' })
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('15')
})
