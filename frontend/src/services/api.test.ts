import { afterEach, expect, test, vi } from 'vitest'
import { apiClient, apiError, getStoredActiveProfileId, invoicesAPI, setStoredActiveProfileId } from './api'
import { downloadLink } from '../components/UpdateNotice'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  setStoredActiveProfileId('')
})

test('el perfil de la ventana prevalece sobre la preferencia modificada en otra ventana', () => {
  const localStorage = { getItem: () => 'otro', setItem: vi.fn() }
  vi.stubGlobal('window', { localStorage })
  expect(getStoredActiveProfileId()).toBe('otro')
  setStoredActiveProfileId('actual')
  expect(getStoredActiveProfileId()).toBe('actual')
  expect(apiClient.defaults.headers.common['X-Profile-Id']).toBe('actual')
})

test('el perfil activo se conserva cuando el navegador bloquea el almacenamiento', () => {
  vi.stubGlobal('window', { get localStorage() { throw Error('bloqueado') } })
  expect(getStoredActiveProfileId()).toBe('')
  setStoredActiveProfileId('perfil')
  expect(getStoredActiveProfileId()).toBe('perfil')
})

test('marcar como pagada no reenvía contenido, fecha ni adjuntos', async () => {
  const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: { id: 'abc', status: 'paid' } })
  await invoicesAPI.setStatus('abc', 'paid')
  expect(put).toHaveBeenCalledWith('/invoices/abc', { status: 'paid' })
})

test('un fallo de red nunca expone los datos de petición en el mensaje', () => {
  const error = { isAxiosError: true, config: { data: 'privado' } }
  expect(apiError(error, 'Fallo')).toBe('Fallo')
  expect(apiError({ ...error, code: 'ETIMEDOUT' }, 'Fallo')).toContain('Comprueba el resultado')
})

test('descarta enlaces de actualización inválidos, inseguros o con credenciales', () => {
  expect(downloadLink('https://facturamas.es/releases/latest')).toBe('https://facturamas.es/releases/latest')
  for (const url of [null, {}, 1, 'https://user@example.com', 'http://example.com', '/download', 'file:///tmp/test', 'javascript:void 0']) {
    expect(downloadLink(url)).toBeUndefined()
  }
})
