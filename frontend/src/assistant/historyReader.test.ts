import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { readHistory, type HistoryInvoice } from './historyReader'

const profileId = 'a'.repeat(24)
const other = 'b'.repeat(24)
const row: HistoryInvoice = {
  id: '1'.repeat(24), profileId, number: 'TEST-1', issueDate: '2026-03-04',
  currency: 'EUR', billingUnit: 'hours', status: 'paid',
  client: { name: 'Estudio', taxId: 'DEMO' },
  lines: [{ description: 'Soporte', quantity: 1.5, unitPrice: 70 }],
}
afterEach(() => vi.restoreAllMocks())

it('only reads projected history from a valid, explicit profile', async () => {
  const { signal } = new AbortController()
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [row, { ...row, status: 'draft' }] })
  for (const id of ['', ' ', '0'.repeat(24), 'x'.repeat(24), profileId + ' ']) {
    await expect(readHistory(id, signal)).rejects.toThrow('perfil')
  }
  expect(get).not.toHaveBeenCalled()
  expect(await readHistory(profileId, signal)).toEqual([row])
  expect(get).toHaveBeenCalledExactlyOnceWith('/reports/history', { signal, headers: { 'X-Profile-Id': profileId } })
})

it('rejects mixed and unprojected records before returning any result, with no full-invoice fallback', async () => {
  const { signal } = new AbortController()
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue(Error('Unexpected read'))
  for (const data of [
    null, {}, [row, null], [row, { ...row, profileId: other }], [row, { ...row, status: 'draft', profileId: other }],
    [row, { ...row, client: { ...row.client, email: 'private' } }], [{ ...row, emitter: { profileId } }],
    [{ ...row, notes: 'Private' }], [{ ...row, lines: [{ ...row.lines[0], vat: 21 }] }],
    [{ ...row, lines: [{ ...row.lines[0], quantity: NaN }] }], [{ ...row, currency: '€' }],
    [{ ...row, issueDate: '2026-02-29' }], [{ ...row, id: '' }], [{ ...row, status: 'unknown' }],
  ]) {
    get.mockResolvedValueOnce({ data })
    await expect(readHistory(profileId, signal)).rejects.toThrow('perfil')
  }
  expect(get.mock.calls.every(([path]) => path === '/reports/history')).toBe(true)
})

it('distinguishes empty history from failure and discards late results after cancellation', async () => {
  const controller = new AbortController()
  const get = vi.spyOn(apiClient, 'get').mockRejectedValueOnce(Error('Sin conexión'))
    .mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [row] })
  await expect(readHistory(profileId, controller.signal)).rejects.toThrow('Sin conexión')
  expect(await readHistory(profileId, controller.signal)).toEqual([])
  const pending = readHistory(profileId, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await expect(readHistory(profileId, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).toHaveBeenCalledTimes(3)
})
