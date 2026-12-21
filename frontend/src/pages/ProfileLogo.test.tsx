import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient, resolveAssetUrl } from '../services/api'
import { TabContext } from '../workspace/refresh'
import Settings from './Settings'

const profile = {
  id: 'a'.repeat(24), name: 'Empresa de prueba', taxId: 'DEMO', type: 'company' as const, key: 'demo', isDefault: true,
  address: 'Calle del ejemplo', city: 'Madrid', postalCode: '28001', country: 'España', email: 'demo@example.org',
  defaultCurrency: 'EUR', defaultSeries: 'DEMO', defaultVat: 21, defaultWithholding: 0, iban: 'ES00',
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQb3gLAAJ+AZ1KaAMtAAAAAElFTkSuQmCC'
const local = '/api/assets/logos/' + profile.id + '-0123456789abcdef.png'
const adapter = apiClient.defaults.adapter
const decode = vi.fn(async () => {})
let width = 300
beforeEach(() => {
  width = 300
  vi.stubGlobal('Image', class {
    naturalWidth = width
    naturalHeight = 2500
    decode = decode
  })
})
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.unstubAllGlobals()
})

async function setup(logoUrl = '') {
  const write = vi.fn()
  const report = vi.fn()
  const updated = vi.fn()
  const current = { ...profile, logoUrl }
  apiClient.defaults.adapter = async config => {
    if (config.method === 'put') {
      const body = JSON.parse(config.data)
      write(config.url, config.headers.get('X-Profile-Id'), body)
      current.logoUrl = body.logoData || body.logoUrl ? local : ''
    }
    return { data: { ...current }, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<TabContext.Provider value={{ active: true, report }}>
    <MemoryRouter><Settings activeProfile={profile} onProfileUpdated={updated} /></MemoryRouter>
  </TabContext.Provider>)
  await screen.findByDisplayValue(profile.name)
  const input = screen.getByLabelText('Archivo del logotipo')
  const url = screen.getByLabelText('URL del logotipo')
  const save = screen.getByRole('button', { name: 'Guardar configuración' }) as HTMLButtonElement
  const choose = (file?: File) => fireEvent.change(input, { target: { files: file ? [file] : [] } })
  return { write, report, updated, save, url, choose }
}
const image = () => new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'marca.png', { type: 'image/png' })

it('separa Pago de Identidad y guarda el IBAN sin volver a subir ni borrar el logotipo local', async () => {
  const { write, save, url } = await setup(local)
  const payment = within(screen.getByRole('region', { name: 'Pago' }))
  const identity = within(screen.getByRole('region', { name: 'Identidad' }))
  expect(payment.queryByLabelText('URL del logotipo')).toBeNull()
  expect(identity.getByRole('img').getAttribute('src')).toBe(resolveAssetUrl(local))
  expect((url as HTMLInputElement).value).toBe('')
  fireEvent.change(payment.getByLabelText('IBAN'), { target: { value: 'ES12' } })
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write).toHaveBeenCalledWith('/settings', profile.id, expect.objectContaining({ iban: 'ES12', logoUrl: local }))
  expect(write.mock.calls[0][2]).not.toHaveProperty('logoData')
})

it('previsualiza y conserva el archivo entre apartados hasta guardar solo los bytes del logotipo', async () => {
  const { write, save, choose, report, updated } = await setup('https://example.org/old.png')
  choose(image())
  await screen.findByText('marca.png')
  expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/png;base64,' + png)
  fireEvent.click(screen.getByRole('button', { name: 'Gestión de datos' }))
  expect(report).toHaveBeenLastCalledWith(true, undefined)
  fireEvent.click(screen.getByRole('button', { name: /Perfil y facturación/ }))
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write).toHaveBeenCalledTimes(1)
  expect(write).toHaveBeenCalledWith('/settings', profile.id, expect.objectContaining({ logoUrl: '', logoData: png }))
  expect(JSON.stringify(write.mock.calls)).not.toContain('marca.png')
  expect(write.mock.calls[0][2]).not.toHaveProperty('logo')
  expect(updated).toHaveBeenCalledOnce()
  expect(screen.getByRole('img').getAttribute('src')).toBe(resolveAssetUrl(local))
  expect(screen.queryByText('marca.png')).toBeNull()
  expect(save.disabled).toBe(true)
})

it('sustituye el archivo por URL sin conexiones de previsualización ni envío de dos orígenes', async () => {
  const { choose, url, save, write } = await setup()
  choose(image())
  await screen.findByText('marca.png')
  fireEvent.change(url, { target: { value: 'https://example.org/nuevo.png' } })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByText('marca.png')).toBeNull()
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write.mock.calls[0][2].logoUrl).toBe('https://example.org/nuevo.png')
  expect(write.mock.calls[0][2]).not.toHaveProperty('logoData')
})

it('distingue cancelar, descartar cambios y quitar el logotipo al guardar', async () => {
  const { choose, save, write } = await setup(local)
  choose()
  expect(save.disabled).toBe(true)
  choose(image())
  await screen.findByText('marca.png')
  fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  await waitFor(() => expect(screen.getByRole('img').getAttribute('src')).toBe(resolveAssetUrl(local)))
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Quitar logotipo' }))
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write.mock.calls[0][2].logoUrl).toBe('')
  expect(write.mock.calls[0][2]).not.toHaveProperty('logoData')
})

it('rechaza archivos vacíos, excesivos, falsos o ilegibles sin sustituir el logotipo guardado', async () => {
  const { choose, save, write } = await setup(local)
  choose(new File([], 'vacío.png'))
  await screen.findByText(/con contenido de hasta/)
  choose(new File(['texto'], 'falso.png', { type: 'image/png' }))
  await screen.findByText(/archivo PNG, JPEG o GIF válido/)
  choose(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'grande.png'))
  await screen.findByText(/con contenido de hasta/)
  decode.mockRejectedValueOnce(new Error())
  choose(image())
  await screen.findByText(/No se pudo abrir la imagen/)
  width = 8000
  choose(image())
  await screen.findByText(/supera los 16 megapíxeles/)
  expect(screen.getByRole('img').getAttribute('src')).toBe(resolveAssetUrl(local))
  expect(save.disabled).toBe(true)
  expect(write).not.toHaveBeenCalled()
})

it('rechaza rutas locales y URL incorrectas y permite rectificar con un archivo', async () => {
  const { url, choose, save, write } = await setup()
  fireEvent.change(url, { target: { value: 'file:///tmp/no.png' } })
  fireEvent.click(save)
  await screen.findByText(/Indica la URL pública/)
  expect(write).not.toHaveBeenCalled()
  choose(image())
  await screen.findByText('marca.png')
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write).toHaveBeenCalledOnce()
})

it('mantiene el archivo para reintentar si el servidor no puede guardar el logotipo', async () => {
  const { choose, save, updated, write } = await setup()
  const send = apiClient.defaults.adapter
  apiClient.defaults.adapter = async () => { throw new Error('test failure') }
  choose(image())
  await screen.findByText('marca.png')
  fireEvent.click(save)
  await screen.findByText('No se pudieron guardar los cambios.')
  expect(updated).not.toHaveBeenCalled()
  expect(screen.getByText('marca.png')).toBeTruthy()
  apiClient.defaults.adapter = send
  fireEvent.click(save)
  await screen.findByText('Configuración guardada.')
  expect(write.mock.calls[0][2].logoData).toBe(png)
})

it('no previsualiza rutas internas ajenas a este perfil', async () => {
  const { url } = await setup()
  fireEvent.change(url, { target: { value: local.replace(profile.id, 'b'.repeat(24)) } })
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.change(url, { target: { value: '/api/assets/logos/../settings' } })
  expect(screen.queryByRole('img')).toBeNull()
})
