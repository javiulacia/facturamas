import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AvailabilityContext, setEnabled } from '../assistant/model'
import type { Bridge } from '../assistant/native'
import { apiClient } from '../services/api'
import { TabContext } from '../workspace/refresh'
import FinancePage from './FinancePage'

const id = 'a'.repeat(24)
const expense = {
  vendor: 'Papelería Norte', taxId: 'B12345678', expenseDate: '2026-03-19', invoiceNumber: 'FN-3',
  currency: 'EUR', amount: 12.10, baseAmount: 10, vatAmount: 2.10, category: 'Material',
}
const pdf = new File(['%PDF-1.6'], 'private.pdf', { type: 'application/pdf' })
const adapter = apiClient.defaults.adapter

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  localStorage.clear()
  delete window.invoicesDesktop
})

async function setup(bridge: Bridge, enabled = true, initial: object[] = []) {
  const assistant = vi.fn(bridge)
  const write = vi.fn()
  const report = vi.fn()
  let rows = initial
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled(id, enabled)
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') {
      const row = JSON.parse(config.data)
      write(config.method, config.headers.get('X-Profile-Id'), row)
      rows = [{ ...row, id: 'c'.repeat(24) }]
    }
    return { data: { rows, attached: [] }, status: 200, statusText: 'OK', headers: {}, config }
  }
  const screenFor = (profileId: string) =>
    <AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
      <TabContext.Provider value={{ active: true, report }}>
        <MemoryRouter><FinancePage profileId={profileId} kind="expenses" /></MemoryRouter>
      </TabContext.Provider>
    </AvailabilityContext.Provider>
  const { rerender } = render(screenFor(id))
  await waitFor(() => expect(screen.getByText('Nuevo gasto')).toHaveProperty('disabled', false))
  return { write, report, assistant, changeProfile: () => rerender(screenFor('b'.repeat(24))) }
}

const load = (...files: File[]) => fireEvent.change(screen.getByLabelText('Justificante del gasto'), { target: { files } })
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const change = (label: string, value: string) => fireEvent.change(input(label), { target: { value } })

it('pide solo los campos, protege el borrador y permite revisar y corregir el gasto', async () => {
  const { assistant, write, report } = await setup(async () => ({
    ...expense, rawText: 'privado', id: 'otra-ficha', profileId: 'otro', data: 'privado', sourceFilename: pdf.name,
  }))
  load(pdf)
  await screen.findByText(/Borrador con IA/)
  expect(assistant).toHaveBeenCalledWith(id, expect.any(String), 'expense', btoa('%PDF-1.6'))
  expect(write).not.toHaveBeenCalled()
  expect(report).toHaveBeenCalledWith(true, undefined)
  expect(input('Total').value).toBe('12.1')
  expect(input('Número de factura').value).toBe(expense.invoiceNumber)
  change('Categoría', 'Oficina')
  fireEvent.click(screen.getByText('Guardar'))
  await screen.findByText(/FN-3 · Oficina/)
  expect(write).toHaveBeenCalledExactlyOnceWith('post', id, {
    ...expense, category: 'Oficina', expenseDate: '2026-03-19T00:00:00Z', manualFields: expect.any(Array),
  })
  expect(JSON.stringify(localStorage)).not.toContain(expense.vendor)
  change('Buscar', 'Oficina')
  expect(screen.getByText('Detalle')).toBeTruthy()
})

it.each([['image/png', '\x89PNG\r\n\x1a\n'], ['image/jpeg', '\xff\xd8\xff']])('admite %s arrastrado y respeta los campos ausentes', async (type, header) => {
  const { write, assistant } = await setup(async () => ({ ...expense, expenseDate: '', amount: null, currency: '' }))
  const file = new File([Uint8Array.from(header, s => s.charCodeAt(0))], 'foto', { type })
  fireEvent.drop(screen.getByLabelText('Digitalizar gasto'), { dataTransfer: { files: [file] } })
  await screen.findByText(/Borrador con IA/)
  expect(assistant).toHaveBeenCalledWith(id, expect.any(String), 'expense', btoa(header))
  for (const field of ['Total', 'Fecha', 'Moneda']) expect(input(field).value).toBe('')
  fireEvent.click(screen.getByText('Guardar'))
  expect(write).not.toHaveBeenCalled()
})

it('rechaza ficheros vacíos, múltiples, grandes o con formato incorrecto antes de pedir la lectura', async () => {
  const { assistant } = await setup(async () => expense)
  const bad = new File(['%PDF-1.6'], 'falso.png', { type: 'image/png' })
  for (const files of [[new File([], 'vacío')], [new File([new Uint8Array(6 * 1024 * 1024 + 1)], 'grande')], [pdf, pdf]]) {
    load(...files)
    expect(screen.getByRole('alert').textContent).toContain('6 MiB')
  }
  load(bad)
  await screen.findByText(/contenido del archivo/)
  expect(assistant).not.toHaveBeenCalled()
})

it.each(['cancelar', 'desactivar', 'cambiar perfil'])('descarta el resultado tardío al %s', async action => {
  let finish!: (value: typeof expense) => void
  const pending = new Promise<typeof expense>(resolve => { finish = resolve })
  const { write, assistant, changeProfile } = await setup(async (_id, _key, task) => task === 'expense' ? pending : {})
  load(pdf)
  await waitFor(() => expect(assistant).toHaveBeenCalledOnce())
  expect(screen.getByText('Nuevo gasto')).toHaveProperty('disabled', true)
  if (action === 'cancelar') fireEvent.click(screen.getByText('Cancelar lectura'))
  else if (action === 'desactivar') act(() => setEnabled(id, false))
  else changeProfile()
  expect(assistant).toHaveBeenCalledWith(id, assistant.mock.calls[0][1], 'cancel', '')
  await act(async () => finish(expense))
  expect(screen.queryByText(/Borrador con IA/)).toBeNull()
  expect(screen.getByText('Nuevo gasto')).toHaveProperty('disabled', false)
  expect(write).not.toHaveBeenCalled()
})

it('sin activar la IA se pueden revisar registros anteriores sin perder campos ni adjuntos', async () => {
  const prior = { ...expense, id: 'c'.repeat(24), rawText: 'original', extra: 'conservar' }
  const { write, assistant } = await setup(async () => expense, false, [prior])
  expect(screen.queryByText('Digitalizar con IA')).toBeNull()
  fireEvent.click(screen.getByText('Detalle'))
  change('Número de factura', 'FN-4')
  change('Categoría', 'Papelería')
  fireEvent.click(screen.getByText('Guardar'))
  await screen.findByText(/FN-4 · Papelería/)
  expect(write).toHaveBeenCalledExactlyOnceWith('put', id, {
    ...prior, invoiceNumber: 'FN-4', category: 'Papelería', manualFields: expect.any(Array),
  })
  expect(assistant).not.toHaveBeenCalled()
})
