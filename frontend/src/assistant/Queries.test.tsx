import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import Queries from './Queries'
import { refineQuestion } from './reports'
import type { Intent } from './domain/sales'

const id = 'a'.repeat(24)
const common: Intent = { accion: 'list', cliente: '', estado: 'all', periodo: 'all', mes: null, anio: null, minimo: null }
const first: Intent = { ...common, cliente: 'Taller Norte', mes: 10, anio: 2025, metrica: 'base' }
const example = '¿Cuánto facturé sin IVA a Taller Norte en octubre de 2025?'

afterEach(() => {
  cleanup()
  delete window.invoicesDesktop
  vi.restoreAllMocks()
})

function show(...results: unknown[]) {
  const assistant = vi.fn(async () => results.shift())
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  render(<MemoryRouter><Queries profileId={id} /></MemoryRouter>)
  return assistant
}

function ask(value: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
}

const empty = { data: { items: [], totals: [], ranking: [] } }

it('retains explicit filters for follow-ups without sharing records, then starts over', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty).mockResolvedValueOnce({ data: {
    totals: [{ currency: 'EUR', amount: 100, count: 1 }], ranking: [],
    items: [{ id: '1', profileId: id, client: { name: 'Cliente privado', taxId: 'DEMO' }, number: 'P-1',
      status: 'issued', issueDate: '2025-10-15', grandTotal: 121, subtotal: 100, currency: 'EUR' }],
  } })
  const assistant = show(first, { ...common, mes: 11 }, { ...common, estado: 'issued' }, { ...common, metrica: 'vat' }, common)
  ask(example)
  expect(await screen.findByText('Base sin IVA')).toBeTruthy()
  expect(screen.getAllByText(/100,00/)).toHaveLength(2)
  expect(screen.queryByText(/121,00/)).toBeNull()
  const check = async (position: number, params: object) => {
    await waitFor(() => expect(get).toHaveBeenCalledTimes(position))
    expect(get).toHaveBeenNthCalledWith(position, '/reports/invoices', expect.objectContaining({
      headers: { 'X-Profile-Id': id }, params: expect.objectContaining(params),
    }))
    await screen.findByRole('button', { name: 'Consultar' })
  }
  await check(1, { from: '2025-10-01', to: '2025-10-31', metric: 'base', client: 'Taller Norte' })
  ask('¿Y en noviembre?')
  await check(2, { from: '2025-11-01', to: '2025-11-30', metric: 'base', client: 'Taller Norte' })
  expect(assistant).toHaveBeenLastCalledWith(id, expect.any(String), 'query', '¿Y en noviembre?')
  ask('¿Y solo las pendientes?')
  await check(3, { from: '2025-11-01', client: 'Taller Norte', status: 'issued', metric: 'base' })
  ask('¿Y el IVA?')
  await check(4, { client: 'Taller Norte', status: 'issued', metric: 'vat' })
  ask('Lista todas las facturas')
  await check(5, { from: undefined, to: undefined, status: undefined, client: undefined, metric: 'total' })
  expect(JSON.stringify(assistant.mock.calls)).not.toContain('Cliente privado')
})

it('clears the last filters and never sends an unscoped follow-up after clearing', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  show(first, { ...common, mes: 11 })
  ask(example)
  fireEvent.click(await screen.findByText('Limpiar conversación'))
  expect(screen.queryByText(example)).toBeNull()
  ask('¿Y en noviembre?')
  expect((await screen.findByRole('alert')).textContent).toMatch(/consulta completa/)
  expect(get).toHaveBeenCalledTimes(1)
})

it('rejects conflicting periods before reading and checks profile and monetary fields', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { items: [{ profileId: 'other' }] } })
    .mockResolvedValueOnce({ data: { items: [{ profileId: id, grandTotal: 200 }] } })
  show({ ...first, trimestre: 2 }, first, first)
  ask(example)
  expect((await screen.findByRole('alert')).textContent).toMatch(/interpretar/)
  expect(get).not.toHaveBeenCalled()
  ask(example)
  await screen.findByText('No se pudieron verificar las facturas del perfil.')
  ask(example)
  await screen.findByText(/Faltan importes/)
})

it('keeps ZIP generation manual and bound to the profile that produced the report', async () => {
  const post = vi.spyOn(apiClient, 'post').mockRejectedValue(Error('Test only'))
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
    totals: [{ currency: 'EUR', amount: 121, count: 1 }], ranking: [],
    items: [{ id: '1', profileId: id, client: { name: 'Taller Norte', taxId: 'DEMO' }, number: 'P-1',
      status: 'issued', issueDate: '2025-10-15', grandTotal: 121, currency: 'EUR' }],
  } })
  show({ ...common, accion: 'zip', cliente: 'Taller Norte' })
  ask('Descargar facturas de Taller Norte')
  const button = await screen.findByRole('button', { name: 'Descargar ZIP de Taller Norte' })
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(button)
  await screen.findByRole('alert')
  expect(post).toHaveBeenCalledExactlyOnceWith('/invoices/download-zip', {
    ids: ['1'], clientName: 'Taller Norte', taxId: 'DEMO',
  }, expect.objectContaining({ headers: { 'X-Profile-Id': id }, responseType: 'blob' }))
})

it('inherits the last year only for a named month or quarter, and never inherits a download', () => {
  const previous: Intent = { ...first, accion: 'zip', anio: null, periodo: 'lastYear' }
  expect(refineQuestion('¿Y el primer trimestre?', { ...common, trimestre: 1 }, previous))
    .toMatchObject({ periodo: 'lastYear', mes: null, trimestre: 1, accion: 'list' })
  expect(refineQuestion('¿Y este mes?', { ...common, periodo: 'month' }, previous))
    .toMatchObject({ periodo: 'month', anio: null, mes: null })
  expect(refineQuestion('¿Y en 2024?', { ...common, anio: 2024 }, previous))
    .toMatchObject({ periodo: 'all', anio: 2024, mes: null })
  expect(() => refineQuestion('¿Y?', common, first)).toThrow()
})

it('opens an annual comparison for two explicit years without sending a prompt to the model', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const assistant = show()
  ask('Compara mi facturación de 2021 y 2023')
  await screen.findByText('Comparativa anual')
  expect(get).toHaveBeenCalledTimes(2)
  for (const year of [2021, 2023]) {
    expect(get).toHaveBeenCalledWith('/reports/invoices', expect.objectContaining({
      params: { from: year + '-01-01', to: year + '-12-31' },
    }))
  }
  expect(assistant).not.toHaveBeenCalled()
})

it('respects the currency of a threshold across items, totals, ranking and follow-ups', async () => {
  const sums = ['EUR', 'USD'].map((currency, index) => ({
    currency, client: { name: 'Taller ' + currency, taxId: currency }, amount: 200 + index, count: 1,
  }))
  const items = sums.map(row => ({ ...row, grandTotal: row.amount, id: row.currency, profileId: id }))
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items, totals: sums, ranking: sums } })
  show({ ...common, accion: 'ranking', minimo: 100 }, { ...common, mes: 11 })
  ask('Principales clientes con facturas de más de 100 €')
  await screen.findByText(/Clientes por facturación en EUR/)
  expect(screen.queryByText(/USD/)).toBeNull()
  expect(screen.getByText('Descargar ZIP de Taller EUR')).toBeTruthy()
  ask('¿Y en noviembre?')
  await waitFor(() => expect(screen.getAllByText(/Clientes por facturación en EUR/)).toHaveLength(2))
  expect(screen.queryByText(/USD/)).toBeNull()
})

it('loads an editable example then links to the record without sending it to the model', async () => {
  const assistant = show()
  const client = { id: 'b'.repeat(24), profileId: id, name: 'Taller Norte', taxId: 'DEMO' }
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  fireEvent.click(screen.getByText('Busca al cliente Taller Norte'))
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
  expect((await screen.findByRole('link')).getAttribute('href')).toEqual('/clients/' + client.id + '/edit')
  expect(assistant).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Limpiar conversación'))
  expect(screen.queryByText('DEMO')).toBeNull()
})

it('separates VAT on sales from quarterly VAT in the profile ledger', async () => {
  const assistant = vi.fn(async () => ({ ...common, metrica: 'vat' }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant,
    assistantTurn: async () => ({ mode: 'query' }) }
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce(empty).mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ data: { revision: 1, entries: [], pending: [], config: { start: '2021-01-01' } } })
  render(<MemoryRouter><Queries profileId={id} chat={{
    profile: { id } as import('../types').Profile, review: vi.fn(),
  }} /></MemoryRouter>)
  const send = async (value: string) => {
    fireEvent.change(screen.getByRole('textbox'), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await screen.findByRole('button', { name: 'Enviar' })
  }
  await send('¿Cuánto facturé?')
  await send('¿Y el IVA?')
  await send('Desglosa el IVA del cuarto trimestre de 2025')
  expect(await screen.findByText('IVA trimestral')).toBeTruthy()
  expect(get.mock.calls.map(args => args[0])).toEqual(['/reports/invoices', '/reports/invoices', '/accounting'])
  expect(assistant).toHaveBeenCalledTimes(2)
})

it('invalidates results and ZIP actions on return after edits in another tab without resubmitting', async () => {
  const { TabContext, dataChanged } = await import('../workspace/refresh')
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
    totals: [{ currency: 'EUR', amount: 121, count: 1 }], ranking: [],
    items: [{ id: '1', profileId: id, client: { name: 'Empresa', taxId: 'DEMO' }, number: 'P-1',
      status: 'issued', issueDate: '2025-10-15', grandTotal: 121, currency: 'EUR' }],
  } })
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant: async () => common }
  const view = (active: boolean) => <MemoryRouter><TabContext.Provider value={{ active, report: vi.fn() }}>
    <Queries profileId={id} />
  </TabContext.Provider></MemoryRouter>
  const { rerender } = render(view(true))
  ask('Facturas emitidas')
  await screen.findByText('Descargar ZIP de Empresa')
  rerender(view(false))
  dataChanged()
  rerender(view(true))
  await screen.findByText(/datos del perfil han cambiado/)
  expect(screen.queryByText(/Descargar ZIP/)).toBeNull()
  expect(get).toHaveBeenCalledOnce()
})

it('opens and closes the local finder without sending the unfinished prompt or reading the profile', () => {
  const get = vi.spyOn(apiClient, 'get')
  const model = show()
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'el presupuesto de ayer' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
  fireEvent.keyDown(screen.getByLabelText('Buscar en este perfil'), { key: 'Escape' })
  expect(screen.queryByLabelText('Buscador local')).toBeNull()
  expect(document.activeElement).toBe(input)
  expect(screen.getByDisplayValue('el presupuesto de ayer')).toBe(input)
  expect(get).not.toHaveBeenCalled()
  expect(model).not.toHaveBeenCalled()
})
