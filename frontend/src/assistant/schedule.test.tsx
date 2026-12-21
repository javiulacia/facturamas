import { useReducer } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { reduceTabs, start } from '../workspace/tabs'
import { ViewPane } from '../workspace/ViewPane'
import { AvailabilityContext, setEnabled } from './model'
import { scheduleDraft, scheduleRule } from './schedule'

const today = new Date(2026, 11, 18)
const rule = (prompt: string) => scheduleRule(prompt, 'EUR', today)
const adapter = apiClient.defaults.adapter
const profile = { id: 'a'.repeat(24), name: 'Ficticio', type: 'company', defaultCurrency: 'EUR' } as Profile
const client = {
  id: 'b'.repeat(24), profileId: profile.id, name: 'Taller Norte', taxId: 'B12345678', address: 'Calle Uno',
  city: 'Madrid', postalCode: '28001', country: 'España',
}
const prompt = 'Para Taller Norte, mantenimiento por 500 € cada día 1.'

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  localStorage.clear()
  delete window.invoicesDesktop
})

test('aplica fechas de calendario locales y conserva precios explícitos', () => {
  expect(rule(prompt)).toEqual({ frequency: 'monthly', interval: 1, startDate: '2027-01-01', servicePrice: 500 })
  expect(rule('Cada día 1, 500 euros por mantenimiento').servicePrice).toBe(500)
  expect(rule('Cada miércoles, 2 horas a 80 €/h')).toMatchObject({
    frequency: 'weekly', startDate: '2026-12-23', servicePrice: null,
  })
  expect(rule('Cada 2 semanas')).toMatchObject({ frequency: 'weekly', interval: 2, startDate: '' })
  expect(rule('Cobrar 12,50 euros el 25 de cada mes')).toMatchObject({ startDate: '2026-12-25', servicePrice: 12.5 })
  expect(rule('Mantenimiento mensual')).toMatchObject({ startDate: '', servicePrice: null })
})

test('descarta cifras ajenas a las horas, precio y plazo y conserva los valores explícitos', () => {
  const guess = { cliente: 'Norte', concepto: 'Soporte', prompt: 'Cada día 1', horas: 1, precioHora: 1, vencimientoDias: 1 }
  expect(scheduleDraft(guess, rule(guess.prompt))).toMatchObject({ horas: null, precioHora: null, vencimientoDias: null })
  const exact = { ...guess, horas: 2, precioHora: 20.5, vencimientoDias: 15,
    prompt: 'Cada 2 semanas, 2 horas a 20,50 € por hora, vencimiento a 15 días' }
  expect(scheduleDraft(exact, rule(exact.prompt))).toMatchObject(exact)
  expect(rule('Cuota de 150 cada mes')).toMatchObject({ servicePrice: 150 })
})

test.each(['anual', 'cada 0 meses', 'cada lunes y jueves', 'mensual o semanal', 'cada día 32',
  'cada día 1 y 15', 'cada viernes hasta diciembre', 'semanal 2 EUR y 3 EUR', 'mensual 500 USD'])(
  'rechaza fechas, importes o frecuencias ambiguos o incompatibles (%s)', text => {
    expect(() => rule(text)).toThrow()
  },
)

function open(clients = [client]) {
  const assistant = vi.fn(async () => ({
    cliente: client.name, concepto: 'Mantenimiento', precioHora: null, horas: null, vencimientoDias: null,
    active: true, schedule: { frequency: 'weekly', startDate: '2000-01-01' },
  }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  setEnabled(profile.id!, true)
  const write = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get') write(config.url, JSON.parse(config.data))
    const data = config.url === '/clients' ? clients : []
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  function Panel() {
    const [state, dispatch] = useReducer(reduceTabs, '/invoice-schedules/new', start)
    const tab = state.tabs.find(t => t.id === state.active)!
    return <AvailabilityContext.Provider value={{ status: { available: true }, refresh: vi.fn() }}>
      <ViewPane key={tab.id} tab={tab} active profile={profile} dispatch={dispatch}
        open={vi.fn()} reloadProfiles={vi.fn()} />
    </AvailabilityContext.Provider>
  }
  render(<Panel />)
  return { write, assistant }
}

async function prepare(text: string) {
  fireEvent.click(await screen.findByText('Crear con IA'))
  expect((await screen.findByText('Programación')).getAttribute('aria-pressed')).toBe('true')
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } })
  fireEvent.click(screen.getByText('Preparar borrador'))
  await screen.findByText('Borrador con IA')
}

test('abre una programación inactiva, revisable, en la ruta y el perfil adecuados', async () => {
  const { write, assistant } = open()
  await prepare(prompt)
  await screen.findByText(/B12345678/)
  expect(assistant).toHaveBeenCalledWith(profile.id, expect.any(String), 'draft', prompt)
  expect(screen.getByRole('tabpanel').getAttribute('data-path')).toBe('/invoice-schedules/new')
  expect(screen.getByRole('checkbox')).toHaveProperty('checked', false)
  expect(screen.getByLabelText('Precio')).toHaveProperty('value', '500')
  expect(screen.getByLabelText('Facturar por')).toHaveProperty('value', 'service')
  expect(screen.getByLabelText(/^Primera emisión/)).toHaveProperty('value', scheduleRule(prompt, 'EUR').startDate)
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Crear programación'))
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith('/invoice-schedules', expect.objectContaining({
    active: false, frequency: 'monthly', billingUnit: 'service',
    client: expect.objectContaining({ id: client.id }), lines: [expect.objectContaining({ unitPrice: 500, quantity: 1 })],
  })))
  expect(write.mock.calls[0][1]).not.toHaveProperty('prompt')
})

test('exige una fecha explícita y rechaza fechas pasadas antes de guardar', async () => {
  const { write } = open()
  await prepare('500 € para Taller Norte semanalmente')
  await screen.findByText(/B12345678/)
  expect(screen.getByLabelText(/^Primera emisión/)).toHaveProperty('value', '')
  fireEvent.click(screen.getByText('Crear programación'))
  await screen.findByText('Indica la primera fecha de emisión.')
  fireEvent.change(screen.getByLabelText(/^Primera emisión/), { target: { value: '2000-01-01' } })
  fireEvent.click(screen.getByText('Crear programación'))
  await screen.findByText(/emisiones retroactivas/)
  expect(write).not.toHaveBeenCalled()
})

test('impide la selección automática ante un homónimo', async () => {
  const { write } = open([client, { ...client, id: 'c'.repeat(24), taxId: 'B87654321' }])
  await prepare(prompt)
  fireEvent.click(screen.getByText('Crear programación'))
  await screen.findByRole('alert')
  expect(write).not.toHaveBeenCalled()
})

test('separa la petición de programación de la consulta y las altas individuales', async () => {
  const { assistant } = open()
  fireEvent.click(await screen.findByText('Crear con IA'))
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'frecuencia sin especificar' } })
  fireEvent.click(screen.getByText('Preparar borrador'))
  await screen.findByRole('alert')
  for (const mode of ['Factura', 'Presupuesto', 'Consultar facturas']) {
    fireEvent.click(screen.getByText(mode))
    expect(screen.getByRole('textbox')).toHaveProperty('value', '')
  }
  fireEvent.click(screen.getByText('Programación'))
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'frecuencia sin especificar')
  expect(assistant).not.toHaveBeenCalled()
})
