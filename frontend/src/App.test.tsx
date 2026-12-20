import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import App from './App'
import { apiClient, getStoredActiveProfileId, setStoredActiveProfileId } from './services/api'

vi.mock('./workspace/TabBar', () => ({ TabBar: () => null }))
vi.mock('./components/UpdateNotice', () => ({ default: () => null }))
vi.mock('./workspace/ViewPane', () => ({
  ViewPane: ({ profile, settingsSection }: { profile: { id: string }; settingsSection?: string }) => {
    const [opened] = useState(settingsSection)
    return <p>Activo {profile.id}{opened && ' · ' + opened}</p>
  },
}))

const profile = { id: '1234567890abcdef01234567', name: 'Perfil de prueba', isDefault: true }
const values = {
  name: profile.name, address: 'Calle Uno', postalCode: '28001', city: 'Madrid',
  taxId: '12345678Z', email: 'perfil@example.org',
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setStoredActiveProfileId('')
  history.replaceState(null, '', '/')
})

test.each([
  ['Sociedad', 'company', 'SOC-'],
  ['Autónomo', 'self_employed', ''],
])('arranque vacío y alta del primer perfil de tipo %s', async (label, type, prefix) => {
  setStoredActiveProfileId('ffffffffffffffffffffffff')
  history.replaceState(null, '', '/settings#backups')
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [] })
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { ...profile, type } })
  render(<App />)
  expect(screen.queryByText('Crea tu primer perfil')).toBeNull()
  await screen.findByText('Crea tu primer perfil')
  expect(get).toHaveBeenCalledTimes(1)
  expect(get).toHaveBeenCalledWith('/profiles')
  expect(getStoredActiveProfileId()).toBe('')
  expect(apiClient.defaults.headers.common['X-Profile-Id']).toBeUndefined()
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Crear perfil'))
  await screen.findByText('Elige sociedad o autónomo')
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio', { name: label }))
  const series = prefix + new Date().getFullYear()
  expect(screen.getByDisplayValue(series)).toBeTruthy()
  for (const [name, value] of Object.entries(values)) {
    fireEvent.change(document.querySelector('input[name=' + name + ']')!, { target: { value } })
  }
  fireEvent.click(screen.getByText('Crear perfil'))
  await screen.findByText('Activo ' + profile.id)
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith('/profiles', { ...values, country: 'España', type, defaultSeries: series })
  expect(getStoredActiveProfileId()).toBe(profile.id)
  expect(apiClient.defaults.headers.common['X-Profile-Id']).toBe(profile.id)
  expect(location.pathname + location.hash).toBe('/dashboard')
})

test('permite recuperar una copia sin crear datos y volver al formulario sin perder lo escrito', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [] })
  const post = vi.spyOn(apiClient, 'post')
  render(<App />)
  const name = await screen.findByLabelText('Nombre o razón social')
  fireEvent.change(name, { target: { value: 'Borrador' } })
  fireEvent.click(screen.getByText('Restaurar una copia'))
  expect(screen.getByText('Seleccionar archivo JSON')).toBeTruthy()
  expect(screen.queryByText('Descargar copia del perfil')).toBeNull()
  fireEvent.click(screen.getByText('Volver a crear un perfil'))
  expect(screen.getByDisplayValue('Borrador')).toBe(name)
  expect(post).not.toHaveBeenCalled()
})

test('un fallo de red o una respuesta incorrecta nunca simulan una instalación vacía', async () => {
  const other = { ...profile, id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Otro', isDefault: false }
  setStoredActiveProfileId(other.id)
  vi.spyOn(apiClient, 'get')
    .mockRejectedValueOnce(Error('Sin conexión'))
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: [{ id: 'inválido' }] })
    .mockResolvedValueOnce({ data: [profile, other] })
  render(<App />)
  for (let attempt = 0; attempt < 3; attempt++) {
    const retry = await screen.findByText(/Reintentar/)
    expect(screen.queryByText('Crear perfil')).toBeNull()
    expect(getStoredActiveProfileId()).toBe(other.id)
    fireEvent.click(retry)
  }
  await screen.findByText('Activo ' + other.id)
  expect(screen.queryByText('Crear perfil')).toBeNull()
})

test.each([
  ['/accounting-setup', 'accounting'],
  ['/settings#backups', 'backups'],
])('abre el acceso %s en la sección de Configuración correspondiente', async (path, section) => {
  history.replaceState(null, '', path)
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [profile] })
  render(<App />)
  await screen.findByText('Activo ' + profile.id + ' · ' + section)
  expect(location.pathname).toBe('/settings')
})
