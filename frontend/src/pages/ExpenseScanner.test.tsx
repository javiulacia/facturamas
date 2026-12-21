import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AvailabilityContext, setEnabled } from '../assistant/model'
import type { Bridge } from '../assistant/native'
import { apiClient } from '../services/api'
import { TabContext } from '../workspace/refresh'
import FinancePage from './FinancePage'

const id = 'a'.repeat(24)
const expenseId = 'c'.repeat(24)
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

async function setup(bridge: Bridge, enabled = true, initial: object[] = [], options: {
  type?: string
  pending?: boolean
  bank?: boolean
} = {}) {
  const assistant = vi.fn(bridge)
  const write = vi.fn()
  const report = vi.fn()
  let rows = initial
  let type = options.type
  let pending = options.pending
  const copy = vi.fn(async (_profile: string, _expense: string) => { pending = false })
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant,
    documents: { get: vi.fn(), save: vi.fn(), reveal: vi.fn(), choose: vi.fn(), copy },
  }
  setEnabled(id, enabled)
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') {
      const row = JSON.parse(config.data)
      write(config.method, config.headers.get('X-Profile-Id'), row)
      const { attachment, ...stored } = row
      if (attachment) {
        stored.sourceFilename = attachment.filename
        type = atob(attachment.data).startsWith('%PDF') ? 'application/pdf' : 'image/png'
        pending = true
      }
      rows = [{ ...stored, id: expenseId }]
      return { data: { id: expenseId }, status: 200, statusText: 'OK', headers: {}, config }
    }
    const data = { rows, attached: type ? [expenseId] : [], attachmentTypes: { [expenseId]: type },
      pendingCopies: pending ? [expenseId] : [] }
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  const screenFor = (profileId: string) =>
    <AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
      <TabContext.Provider value={{ active: true, report }}>
        <MemoryRouter><FinancePage profileId={profileId} kind={options.bank ? 'bank-movements' : 'expenses'} /></MemoryRouter>
      </TabContext.Provider>
    </AvailabilityContext.Provider>
  const { rerender } = render(screenFor(id))
  await waitFor(() => expect(screen.getByText(options.bank ? 'Nuevo movimiento' : 'Nuevo gasto')).toHaveProperty('disabled', false))
  return { write, report, assistant, copy, changeProfile: () => rerender(screenFor('b'.repeat(24))) }
}

const load = (...files: File[]) => fireEvent.change(screen.getByLabelText('Justificante del gasto'), { target: { files } })
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const change = (label: string, value: string) => fireEvent.change(input(label), { target: { value } })

it('pide solo los campos, protege el borrador y permite revisar y corregir el gasto', async () => {
  const { assistant, write, report, copy } = await setup(async () => ({
    ...expense, rawText: 'privado', id: 'otra-ficha', profileId: 'otro', data: 'privado', sourceFilename: 'del-modelo.pdf',
    attachment: { filename: 'del-modelo.pdf', data: 'nunca' },
  }))
  load(pdf)
  await screen.findByText(/Borrador con IA/)
  expect(assistant).toHaveBeenCalledWith(id, expect.any(String), 'expense', btoa('%PDF-1.6'))
  expect(write).not.toHaveBeenCalled()
  expect(copy).not.toHaveBeenCalled()
  expect(screen.getByText(pdf.name)).toBeTruthy()
  expect(report).toHaveBeenCalledWith(true, undefined)
  expect(input('Total').value).toBe('12.1')
  expect(input('Número de factura').value).toBe(expense.invoiceNumber)
  change('Categoría', 'Oficina')
  fireEvent.click(screen.getByText('Guardar'))
  await screen.findByText(/FN-3 · Oficina/)
  expect(write).toHaveBeenCalledExactlyOnceWith('post', id, {
    ...expense, category: 'Oficina', expenseDate: '2026-03-19T00:00:00Z', manualFields: expect.any(Array),
    attachment: { filename: pdf.name, data: btoa('%PDF-1.6') },
  })
  expect(copy).toHaveBeenCalledExactlyOnceWith(id, expenseId)
  expect(JSON.stringify(localStorage)).not.toContain(pdf.name)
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
  const { write, assistant, copy } = await setup(async () => expense, false, [prior], { type: 'application/pdf' })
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
  expect(copy).not.toHaveBeenCalled()
  expect(screen.getByRole('link', { name: 'PDF' })).toBeTruthy()
})

function newExpense() {
  fireEvent.click(screen.getByText('Nuevo gasto'))
  change('Proveedor', expense.vendor)
  change('Fecha', expense.expenseDate)
  change('Total', String(expense.amount))
}

it('adjunta un PNG sin IA y reintenta solo la copia cuando el destino temporalmente no está disponible', async () => {
  const { copy, write, assistant } = await setup(async () => expense, false)
  copy.mockRejectedValueOnce(Error('iCloud Drive no está disponible.'))
  newExpense()
  const header = '\x89PNG\r\n\x1a\n'
  const file = new File([Uint8Array.from(header, s => s.charCodeAt(0))], 'foto.png', { type: 'image/png' })
  load(file)
  await screen.findByText(file.name)
  expect(copy).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Guardar'))
  await screen.findByText(/Copia pendiente/)
  expect(screen.getByRole('alert').textContent).toContain('iCloud Drive no está disponible.')
  expect(screen.queryByText('Guardar')).toBeNull()
  expect(write).toHaveBeenCalledExactlyOnceWith('post', id, expect.objectContaining({
    attachment: { filename: file.name, data: btoa(header) },
  }))
  expect(assistant).not.toHaveBeenCalled()
  expect(copy).toHaveBeenCalledExactlyOnceWith(id, expenseId)
  expect(screen.getByRole('link', { name: 'PNG' }).getAttribute('href')).toContain('/expenses/' + expenseId + '/pdf?profileId=' + id)
  fireEvent.click(screen.getByText('Reintentar copia'))
  await waitFor(() => expect(screen.queryByText(/Copia pendiente/)).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(copy).toHaveBeenNthCalledWith(2, id, expenseId)
  expect(write).toHaveBeenCalledTimes(1)
})

it('recupera copias pendientes de sesiones anteriores sin volver a crear el gasto', async () => {
  const { write, copy } = await setup(async () => expense, false, [{ ...expense, id: expenseId }],
    { type: 'image/jpeg', pending: true })
  expect(screen.getByRole('link', { name: 'JPEG' })).toBeTruthy()
  fireEvent.click(screen.getByText('Reintentar copia'))
  await waitFor(() => expect(screen.queryByText(/Copia pendiente/)).toBeNull())
  expect(write).not.toHaveBeenCalled()
  expect(copy).toHaveBeenCalledExactlyOnceWith(id, expenseId)
})

it('puede sustituir un justificante existente y avisa de las copias anteriores', async () => {
  const { write, copy } = await setup(async () => expense, false, [{ ...expense, id: expenseId }], { type: 'image/jpeg' })
  fireEvent.click(screen.getByText('Detalle'))
  expect(screen.getByText('Sustituir justificante')).toBeTruthy()
  load(pdf)
  await screen.findByText(pdf.name)
  expect(screen.getByText(/Las copias anteriores se conservarán/)).toBeTruthy()
  fireEvent.click(screen.getByText('Guardar'))
  await screen.findByRole('link', { name: 'PDF' })
  expect(write).toHaveBeenCalledExactlyOnceWith('put', id, expect.objectContaining({
    id: expenseId, attachment: { filename: pdf.name, data: btoa('%PDF-1.6') },
  }))
  expect(copy).toHaveBeenCalledExactlyOnceWith(id, expenseId)
})

it('permite deshacer una selección sin perder el adjunto anterior y valida el formato en la edición manual', async () => {
  const { write, copy } = await setup(async () => expense, false, [{ ...expense, id: expenseId }], { type: 'image/jpeg' })
  fireEvent.click(screen.getByText('Detalle'))
  load(new File(['texto'], 'falso.pdf', { type: 'application/pdf' }))
  await screen.findByText(/contenido del archivo/)
  load(pdf)
  await screen.findByText(pdf.name)
  fireEvent.click(screen.getByText('Quitar selección'))
  fireEvent.click(screen.getByText('Guardar'))
  await waitFor(() => expect(screen.queryByText('Guardar')).toBeNull())
  expect(write).toHaveBeenCalledOnce()
  expect(write.mock.calls[0][2]).not.toHaveProperty('attachment')
  expect(copy).not.toHaveBeenCalled()
  expect(screen.getByRole('link', { name: 'JPEG' })).toBeTruthy()
})

it('al cancelar el borrador digitalizado no conserva ni copia el fichero en el siguiente gasto', async () => {
  const { write, copy } = await setup(async () => expense)
  load(pdf)
  await screen.findByText(pdf.name)
  fireEvent.click(screen.getByText('Cancelar'))
  expect(write).not.toHaveBeenCalled()
  newExpense()
  expect(screen.queryByText(pdf.name)).toBeNull()
  fireEvent.click(screen.getByText('Guardar'))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  expect(write.mock.calls[0][2]).not.toHaveProperty('attachment')
  expect(copy).not.toHaveBeenCalled()
})

it('no ofrece el selector de justificantes en movimientos de banco', async () => {
  const { copy } = await setup(async () => expense, true, [], { bank: true })
  fireEvent.click(screen.getByText('Nuevo movimiento'))
  expect(screen.queryByLabelText('Justificante del gasto')).toBeNull()
  expect(copy).not.toHaveBeenCalled()
})
