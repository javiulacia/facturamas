import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { apiClient } from '../services/api'
import { TabContext } from '../workspace/refresh'
import type { AssistantDraft } from '../assistant/domain/documents'
import type { Client, Profile } from '../types'
import { formatCurrency } from '../utils'
import { newLine } from '../utils/billing'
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
  const reads = vi.fn()
  const report = vi.fn()
  const onAssistant = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method === 'get') reads(config.url, config.headers.get('X-Profile-Id'))
    const data = config.url === '/clients' && config.method === 'get' ? clients : write(JSON.parse(config.data))
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter>
    <TabContext.Provider value={{ active: true, report }}>
      <Form mode="create" activeProfile={profile} settings={profile} aiDraft={aiDraft} onAssistant={onAssistant} />
    </TabContext.Provider>
  </MemoryRouter>)
  return { write, reads, report, onAssistant }
}

const field = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!

test('una URL antigua no puede convertir un borrador heredado en una emisión', async () => {
  const writes = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') writes()
    const data = config.url === '/clients' ? [client] : { id: 'legacy', status: 'draft', client, lines: [] }
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter initialEntries={['/invoices/legacy/edit']}><Routes>
    <Route path="/invoices/:id/edit" element={<InvoiceForm mode="edit" activeProfile={profile} settings={profile} />} />
  </Routes></MemoryRouter>)
  await screen.findByText(/no consta como emitido/)
  expect(document.querySelector('form')).toBeNull()
  expect(writes).not.toHaveBeenCalled()
})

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

test('el presupuesto conserva la corrección a seis horas, la base y los 30 días de validez sin reservar número', async () => {
  const first = { concepto: 'Soporte', horas: 6, precioHora: 65 }
  const { write, reads } = openForm(BudgetForm, { ...draft, ...first, lines: [first] })
  await screen.findByText(client.taxId)
  expect(field('lines.0.quantity').value).toBe('6')
  expect(field('lines.0.unitPrice').value).toBe('65')
  expect(document.body.textContent).toContain(formatCurrency(390))
  const issue = Date.parse(field('issueDate').value)
  expect(Date.parse(field('validUntil').value) - issue).toBe(30 * 86400000)
  fireEvent.change(field('issueDate'), { target: { value: '2026-12-21' } })
  expect(field('validUntil').value).toBe('2027-01-20')
  expect(reads).toHaveBeenCalledExactlyOnceWith('/clients', profile.id)
  expect(write).not.toHaveBeenCalled()
})

test.each(forms)('$action muestra todas las líneas corregidas y selecciona el homónimo indicado por NIF', async ({ Form, action, date }) => {
  const other = { ...client, id: 'c'.repeat(24), taxId: 'B87654321' }
  const first = { concepto: 'Soporte técnico', horas: 6, precioHora: 65 }
  const second = { concepto: 'Diseño', horas: 1.5, precioHora: 42.25 }
  const proposal = { ...draft, ...first, lines: [first, second], sourceTaxId: other.taxId }
  const { write, reads } = openForm(Form, proposal, [client, other, { ...other, profileId: 'd'.repeat(24) }])
  await screen.findByText(other.taxId)
  expect(reads).toHaveBeenCalledExactlyOnceWith('/clients', profile.id)
  expect(field('client.id').value).toBe(other.id)
  expect(field('billingUnit').value).toBe('hours')
  expect(screen.getAllByPlaceholderText('Descripción')).toHaveLength(2)
  for (const [index, item] of proposal.lines.entries()) {
    expect(field('lines.' + index + '.description').value).toBe(item.concepto)
    expect(field('lines.' + index + '.quantity').value).toBe(String(item.horas))
    expect(field('lines.' + index + '.unitPrice').value).toBe(String(item.precioHora))
  }
  expect(document.body.textContent).toContain(formatCurrency(453.38))
  fireEvent.change(field('issueDate'), { target: { value: '2028-02-01' } })
  expect(field(date).value).toBe('2028-03-02')
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: action }))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  expect(write.mock.calls[0][0]).toMatchObject({
    client: { id: other.id, taxId: other.taxId }, [date]: '2028-03-02T00:00:00.000Z',
    billingUnit: 'hours', currency: 'EUR',
    lines: [
      { description: first.concepto, quantity: 6, unitPrice: 65, vat: 10 },
      { description: second.concepto, quantity: 1.5, unitPrice: 42.25, vat: 10 },
    ],
  })
})

test.each(forms)('$action conserva los importes de varios servicios independientes', async ({ Form, action }) => {
  const first = { concepto: 'Consulta', horas: null, precioHora: 95.05, precioFijo: true }
  const second = { ...first, concepto: 'Informe', precioHora: 125.8 }
  const { write } = openForm(Form, { ...draft, ...first, lines: [first, second] })
  await screen.findByText(client.taxId)
  expect(field('billingUnit').value).toBe('service')
  expect(field('lines.0.unitPrice').value).toBe('95.05')
  expect(field('lines.1.unitPrice').value).toBe('125.8')
  expect(document.body.textContent).toContain(formatCurrency(220.85))
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: action }))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  expect(write.mock.calls[0][0].lines).toMatchObject([
    { description: 'Consulta', quantity: 1, unitPrice: 95.05 },
    { description: 'Informe', quantity: 1, unitPrice: 125.8 },
  ])
})

test.each(forms)('$action impide reinterpretar horas como servicios en un documento mixto', ({ Form, action }) => {
  const service = { concepto: 'Informe', horas: null, precioHora: 108, precioFijo: true }
  const { write, reads } = openForm(Form, { ...draft, ...service, lines: [service, draft] })
  expect(screen.getByRole('alert').textContent).toContain('una sola unidad')
  expect(screen.queryByRole('button', { name: action })).toBeNull()
  expect(reads).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

test('al repetir conserva unidad, precios e impuestos y permite editar la copia sin alterar el original', async () => {
  const source = { ...newLine(profile), quantity: 3, description: 'Consultoría', unitPrice: 120, vat: 21 }
  const { write } = openForm(InvoiceForm, {
    ...draft, sourceTaxId: client.taxId, lines: [draft],
    repeat: { number: 'D-00001', currency: 'EUR', billingUnit: 'days', lines: [source] },
  })
  await screen.findByText(client.taxId)
  expect(field('billingUnit').value).toBe('days')
  expect(field('lines.0.quantity').value).toBe('3')
  expect(field('lines.0.unitPrice').value).toBe('120')
  expect(field('lines.0.description').value).toBe('Consultoría')
  expect(document.body.textContent).toContain(formatCurrency(435.6))
  fireEvent.change(field('lines.0.unitPrice'), { target: { value: '150' } })
  expect(source.unitPrice).toBe(120)
  expect(write).not.toHaveBeenCalled()
})
