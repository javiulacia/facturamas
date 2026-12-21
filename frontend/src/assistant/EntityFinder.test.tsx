import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { loadEntityIndex } from './entityIndex'
import { rankEntities, searchTerm } from './domain/entitySearch'
import EntityFinder from './EntityFinder'

const profileId = 'a'.repeat(24)
const other = 'b'.repeat(24)
const id = '1'.repeat(24)
const client = { profileId, id, name: 'Mármoles Vega SL', taxId: 'T-001' }
const doc = { profileId, id, client, currency: 'EUR', grandTotal: 10, issueDate: '2026-03-14', notes: 'Privado' }
const replies: Record<string, unknown> = {
  '/clients': [{ ...client, address: 'Privado' }],
  '/contacts': [{ profileId, id, name: 'Ana Vega', company: client.name, phone: 'Privado' }],
  '/reports/invoices': { items: [{ ...doc, number: 'FAC-2026-00012' }] },
  '/budgets': [{ ...doc, number: 'PRE-2026-00012' }],
  '/invoice-schedules': [{ ...doc, name: 'Cuota Vega', active: true }],
  '/expenses': { rows: [{ profileId, vendor: 'Vega', amount: 10, currency: 'EUR', rawText: 'Privado' }] },
  '/bank-movements': { rows: [{ profileId, description: 'Pago a Vega', totalCents: 500, currency: 'EUR', fields: { foo: 'Privado' } }] },
  '/accounting': {
    revision: 1, suppliers: [{ name: 'Proveedor Vega', account: '4100001' }], accounts: { 4300001: 'Mármoles Vega' },
    entries: [{ kind: 'purchase', seq: 4, number: 'R-302', id: 'demo-1', party: 'Vega', date: '2026-03-14', total: 250 }],
  },
}
const input = () => screen.getByRole('searchbox')
const search = (value: string) => fireEvent.change(input(), { target: { value } })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.invoicesDesktop
})

it('projects only searchable fields from the profile and uses document or list routes for all eleven categories', async () => {
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async path => ({ data: replies[path] }))
  const { signal } = new AbortController()
  const index = await loadEntityIndex(profileId, signal)
  expect(index.missing).toEqual([])
  expect(JSON.stringify(index)).not.toContain('Privado')
  expect(get).toHaveBeenCalledTimes(8)
  for (const [path, config] of get.mock.calls) {
    expect(Object.keys(replies)).toContain(path)
    expect(config).toEqual({ signal, headers: { 'X-Profile-Id': profileId } })
  }
  const matches = rankEntities(index.items, searchTerm('Vega')!)
  expect(matches).toHaveLength(11)
  expect(Object.fromEntries(matches.map(({ entity }) => [entity.kind, entity.to]))).toEqual({
    clients: '/clients/' + id + '/edit', contacts: '/contacts/' + id + '/edit',
    suppliers: '/suppliers', invoices: '/invoices/' + id, budgets: '/budgets/' + id,
    purchases: '/purchases/demo-1', expenses: '/expenses', bank: '/bank-movements',
    journal: '/journal/demo-1', accounts: '/ledger/4300001', schedules: '/invoice-schedules/' + id + '/edit',
  })
  expect(rankEntities(index.items, searchTerm('12', true)!).map(hit => hit.entity.kind)).toEqual(['invoices', 'budgets'])
  expect(rankEntities(index.items, searchTerm('fac202600012')!)[0].entity.kind).toBe('invoices')
  expect(rankEntities(index.items, searchTerm('4300001')!)[0].entity.kind).toBe('accounts')
})

it('searches and filters locally with no model request, no writes and explicit customer selection', async () => {
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async path => ({ data: replies[path] }))
  const post = vi.spyOn(apiClient, 'post').mockRejectedValue(Error('Unexpected write'))
  const assistantTurn = vi.fn()
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistantTurn }
  const choose = vi.fn()
  const close = vi.fn()
  render(<MemoryRouter><EntityFinder profileId={profileId} onClose={close} onSelectCustomer={choose} /></MemoryRouter>)
  search('Ve')
  expect(get).not.toHaveBeenCalled()
  search('Vega')
  await screen.findByText('11 resultados')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'clients' } })
  search('Maromles')
  expect(screen.getByText('1 resultado')).toBeTruthy()
  expect(screen.getByText(/Coincidencia aproximada/)).toBeTruthy()
  expect(choose).not.toHaveBeenCalled()
  fireEvent.keyDown(input(), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByRole('link'))
  fireEvent.click(screen.getByRole('button', { name: 'Elegir cliente' }))
  expect(choose).toHaveBeenCalledExactlyOnceWith(client.name, client.taxId)
  expect(close).toHaveBeenCalledOnce()
  expect(get).toHaveBeenCalledTimes(8)
  expect(assistantTurn).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it('drops mixed results, still shows valid sources, retries and closes on Escape', async () => {
  let failed = true
  vi.spyOn(apiClient, 'get').mockImplementation(async path => {
    if (failed && path === '/expenses') return { data: { rows: [{ profileId: other, vendor: 'Vega confidencial' }] } }
    if (failed && path === '/contacts') throw Error('Privado')
    return { data: replies[path] }
  })
  const close = vi.fn()
  render(<MemoryRouter><EntityFinder profileId={profileId} onClose={close} /></MemoryRouter>)
  search('Vega')
  await screen.findByText('9 resultados')
  expect(screen.getByRole('alert').textContent).toContain('contactos, gastos')
  expect(screen.queryByText(/confidencial|Privado/)).toBeNull()
  failed = false
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await screen.findByText('11 resultados')
  fireEvent.keyDown(input(), { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
})

it('aborts pending reads and resets all visible information before rendering a different profile', async () => {
  const signals: AbortSignal[] = []
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, config) => {
    signals.push(config?.signal as AbortSignal)
    return { data: replies[path] }
  })
  const panel = (id: string) => <MemoryRouter><EntityFinder profileId={id} onClose={vi.fn()} /></MemoryRouter>
  const view = render(panel(profileId))
  search('Vega')
  await screen.findByText('11 resultados')
  view.rerender(panel(other))
  expect(screen.queryAllByRole('link')).toHaveLength(0)
  expect((input() as HTMLInputElement).value).toBe('')
  expect(signals.every(signal => signal.aborted)).toBe(true)
  get.mockImplementation(async (_path, config) => {
    signals.push(config?.signal as AbortSignal)
    return new Promise(() => {})
  })
  search('Prueba')
  await waitFor(() => expect(signals).toHaveLength(16))
  view.unmount()
  expect(signals.every(signal => signal.aborted)).toBe(true)
})

it('refuses explicit conflicting accounting profiles, invalid scopes and late reads', async () => {
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async path => ({
    data: path === '/accounting' ? { profileId: other, revision: 1, accounts: { 4300001: 'Privado' } } : replies[path],
  }))
  const controller = new AbortController()
  const invalid = await loadEntityIndex('', controller.signal)
  expect(invalid.items).toEqual([])
  expect(get).not.toHaveBeenCalled()
  const index = await loadEntityIndex(profileId, controller.signal)
  expect(index.missing).toEqual(['contabilidad'])
  expect(JSON.stringify(index)).not.toContain('Privado')
  const late = loadEntityIndex(profileId, controller.signal)
  controller.abort()
  await expect(late).rejects.toMatchObject({ name: 'AbortError' })
})
