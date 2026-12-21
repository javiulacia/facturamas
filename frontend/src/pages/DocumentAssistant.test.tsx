import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import { TabContext } from '../workspace/refresh'
import type { AssistantDraft } from '../assistant/model'
import type { Client, Profile } from '../types'
import InvoiceForm from './InvoiceForm'
import BudgetForm from './BudgetForm'

const client: Client = {
  id: 'b'.repeat(24), profileId: 'a'.repeat(24), name: 'Taller Norte', taxId: 'B12345678',
  address: 'Calle Uno', city: 'Madrid', postalCode: '28001', country: 'España',
}
const profile: Profile = {
  ...client, id: client.profileId, key: 'demo', email: 'demo@example.com', name: 'Demostración',
  type: 'company', isDefault: true, defaultCurrency: 'EUR', defaultVat: 10, defaultWithholding: 15, defaultSeries: 'D',
}
const draft: AssistantDraft = {
  cliente: 'TALLER  NORTE', concepto: 'Soporte técnico', horas: 8, precioHora: 65, vencimientoDias: 30,
  prompt: '8 horas de soporte técnico para Taller Norte a 65 € la hora, vencimiento a 30 días.',
}
const forms = [
  { Form: InvoiceForm, action: 'Crear factura', date: 'dueDate' },
  { Form: BudgetForm, action: 'Crear presupuesto', date: 'validUntil' },
]
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
})

function openForm(Form: typeof InvoiceForm, aiDraft?: AssistantDraft, clients: Client[] = [client]) {
  const write = vi.fn()
  const report = vi.fn()
  const onAssistant = vi.fn()
  apiClient.defaults.adapter = async config => {
    const data = config.url === '/clients' && config.method === 'get' ? clients : write(JSON.parse(config.data))
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter>
    <TabContext.Provider value={{ active: true, report }}>
      <Form mode="create" activeProfile={profile} settings={profile} aiDraft={aiDraft} onAssistant={onAssistant} />
    </TabContext.Provider>
  </MemoryRouter>)
  return { write, report, onAssistant }
}

const field = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!

test('conserva la clave de emisión cuando se pierde la respuesta del servidor', async () => {
  openForm(InvoiceForm, draft)
  await screen.findByText(client.taxId)
  const keys: string[] = []
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  try {
    apiClient.defaults.adapter = async config => {
      keys.push(String(config.headers.get('Idempotency-Key')))
      if (keys.length === 1) throw Error('Se perdió la respuesta')
      return { data: { id: '1' }, status: 201, statusText: 'Created', headers: {}, config }
    }
    const submit = screen.getByRole('button', { name: 'Crear factura' })
    fireEvent.click(submit)
    await waitFor(() => expect(alert).toHaveBeenCalledOnce())
    fireEvent.click(submit)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/)
    expect(keys[1]).toBe(keys[0])
  } finally {
    alert.mockRestore()
  }
})

test.each(forms)('$action muestra la propuesta, respeta el perfil y solo escribe al confirmar', async ({ Form, action, date }) => {
  const { write, report } = openForm(Form, draft)
  await screen.findByText(client.taxId)
  expect(report).toHaveBeenCalledWith(true, undefined)
  expect(field('client.id').value).toBe(client.id)
  expect(field('lines.0.description').value).toBe(draft.concepto)
  expect(field('lines.0.quantity').value).toBe('8')
  expect(field('lines.0.unitPrice').value).toBe('65')
  fireEvent.change(field('issueDate'), { target: { value: '2028-02-01' } })
  expect(field(date).value).toBe('2028-03-02')
  fireEvent.change(field(date), { target: { value: '2028-03-25' } })
  fireEvent.change(field('issueDate'), { target: { value: '2028-02-02' } })
  expect(field(date).value).toBe('2028-03-25')
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: action }))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  const payload = write.mock.calls[0][0]
  expect(payload).toMatchObject({
    lines: [{ quantity: 8, unitPrice: 65, vat: 10, withholding: 0 }],
    client: { id: client.id, name: client.name }, [date]: '2028-03-25T00:00:00.000Z',
  })
  expect(payload).not.toHaveProperty('prompt')
})

test.each(forms)('$action conserva el precio fijo como un único servicio', async ({ Form, action }) => {
  const { write } = openForm(Form, {
    ...draft, prompt: 'Necesito facturar 1.250,50 € a Taller Norte por soporte técnico',
    horas: null, precioHora: 1250.5, precioFijo: true, vencimientoDias: null,
  })
  await screen.findByText(client.taxId)
  expect(screen.getByText(/precio fijo del servicio/)).toBeTruthy()
  expect(field('billingUnit').value).toBe('service')
  expect(field('lines.0.unitPrice').value).toBe('1250.5')
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: action }))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  expect(write.mock.calls[0][0]).toMatchObject({
    billingUnit: 'service', lines: [{ quantity: 1, unitPrice: 1250.5, vat: 10, withholding: 0 }],
  })
})

test.each(forms)('$action abre el asistente desde un alta manual sin enviar el formulario', async ({ Form }) => {
  const { onAssistant, write } = openForm(Form)
  fireEvent.click(screen.getByRole('button', { name: 'Crear con IA' }))
  expect(onAssistant).toHaveBeenCalledOnce()
  expect(write).not.toHaveBeenCalled()
})

test.each([
  [client, { ...client, id: 'd'.repeat(24) }],
  [{ ...client, profileId: 'c'.repeat(24) }],
  [{ ...client, name: 'Taller Norte Madrid' }],
])('exige selección manual ante coincidencias ambiguas, ajenas o parciales (%#)', async (...clients) => {
  const { write } = openForm(InvoiceForm, draft, clients)
  fireEvent.click(screen.getByRole('button', { name: 'Crear factura' }))
  await screen.findByRole('alert')
  expect(field('client.id').value).toBe('')
  expect(write).not.toHaveBeenCalled()
})

test('los valores ausentes quedan vacíos hasta que se completen', async () => {
  const { write } = openForm(InvoiceForm, { ...draft, horas: null, precioHora: null, vencimientoDias: null })
  await screen.findByText(client.taxId)
  expect(field('lines.0.quantity').value).toBe('')
  expect(field('lines.0.unitPrice').value).toBe('')
  expect(screen.getByText(/Faltan datos.*horas, precio/)).toBeTruthy()
  expect(field('dueDate').value).toBe(field('issueDate').value)
  fireEvent.click(screen.getByRole('button', { name: 'Crear factura' }))
  await screen.findByRole('alert')
  expect(write).not.toHaveBeenCalled()
})

test('la carga de clientes respeta cambios manuales en la búsqueda', async () => {
  openForm(InvoiceForm, draft)
  fireEvent.change(screen.getByPlaceholderText(/Escribe nombre/), { target: { value: 'Norte' } })
  await screen.findByRole('button', { name: /Taller Norte/ })
  expect(field('client.id').value).toBe('')
  expect(screen.getByDisplayValue('Norte')).toBeTruthy()
})

test.each(['', 'B00000001'])('el historial exige verificar el NIF de origen aunque el nombre coincida (%s)', async sourceTaxId => {
  const { write } = openForm(InvoiceForm, { ...draft, sourceTaxId })
  fireEvent.click(screen.getByRole('button', { name: 'Crear factura' }))
  await screen.findByRole('alert')
  expect(field('client.id').value).toBe('')
  expect(write).not.toHaveBeenCalled()
})

test('el historial identifica por NIF aunque el nombre haya cambiado', async () => {
  const { write } = openForm(BudgetForm, { ...draft, sourceTaxId: client.taxId, cliente: 'Nombre anterior' })
  await screen.findByText(client.taxId)
  expect(field('client.id').value).toBe(client.id)
  expect(write).not.toHaveBeenCalled()
})
