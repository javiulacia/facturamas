import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { readInvoiceReport, readJournal, readList } from './profileReader'

const id = 'a'.repeat(24)
afterEach(() => vi.restoreAllMocks())

it.each(['', ' ', 'other', id + ' '])('blocks an invalid scope %j on every read channel', async profile => {
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue(Error('Unexpected read'))
  const { signal } = new AbortController()
  await expect(readList(profile, '/clients', signal)).rejects.toThrow('perfil')
  await expect(readInvoiceReport(profile, signal)).rejects.toThrow('perfil')
  await expect(readJournal(profile, signal)).rejects.toThrow('perfil')
  expect(get).not.toHaveBeenCalled()
})

it('rejects a cancelled request before reading and after a delayed response', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [{ profileId: id }] })
  const controller = new AbortController()
  const pending = readList(id, '/invoices', controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await expect(readList(id, '/invoices', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).toHaveBeenCalledOnce()
})
