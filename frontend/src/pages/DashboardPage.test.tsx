import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import { formatCurrency } from '../utils'
import type { Profile } from '../types'
import DashboardPage from './DashboardPage'

const adapter = apiClient.defaults.adapter
const profile = { id: 'primero', type: 'company', name: 'Empresa de prueba', defaultCurrency: 'EUR' } as Profile
const invoice = { id: 'a', status: 'issued', currency: 'EUR', issueDate: '2026-03-17', dueDate: '2026-03-19',
  client: { name: 'Estudio Sur' }, number: 'S-01', subtotal: 100, grandTotal: 121, vatAmount: 21 }
const books = {
  revision: 1, config: { start: '2026-01-01', activity: 'Servicios' },
  accounts: { 430: 'Clientes', 705: 'Servicios', 477: 'IVA' },
  entries: [{ kind: 'sale', id: 'asiento', seq: 1, date: invoice.issueDate, sourceId: invoice.id, number: invoice.number,
    party: invoice.client.name, remaining: 5100,
    lines: [{ account: '705', credit: 10000, debit: 0 }, { account: '430', debit: 12100, credit: 0 }, { account: '477', credit: 2100, debit: 0 }],
    taxes: [{ base: 10000, vat: 2100, deductible: 0 }] }],
}

function renderProfile(id = profile.id) {
  return <MemoryRouter><DashboardPage activeProfile={{ ...profile, id }} /></MemoryRouter>
}

function setup(respond: (url: string, id: string) => unknown) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 2, 20, 12))
  apiClient.defaults.adapter = async config => {
    const data = await respond(config.url!, String(config.headers.get('X-Profile-Id')))
    return { data: data ?? [], status: config.method === 'post' ? 204 : 200, statusText: 'OK', headers: {}, config }
  }
  return render(renderProfile())
}

afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.useRealTimers()
})

it('actualiza programaciones una vez antes de consultar el perfil y abre el cierre seleccionado', async () => {
  const calls: string[] = []
  setup((url, id) => {
    calls.push(id + url)
    if (url === '/accounting') return books
    if (url === '/invoices') return [invoice]
  })
  const vat = await screen.findByRole('link', { name: /IVA del trimestre/ })
  expect(calls[0]).toBe('primero/invoice-schedules/generate-due')
  expect(calls.slice(1).sort()).toEqual(['primero/accounting', 'primero/budgets', 'primero/invoice-schedules', 'primero/invoices'])
  expect(vat.getAttribute('href')).toBe('/quarters/2026-Q1')
  expect(vat.querySelector('strong')?.textContent).toBe(formatCurrency(21))
  fireEvent.click(screen.getByRole('button', { name: 'Año siguiente' }))
  fireEvent.click(screen.getByRole('button', { name: '3T' }))
  expect(vat.getAttribute('href')).toBe('/quarters/2027-Q3')
  expect(vat.querySelector('strong')?.textContent).toBe(formatCurrency(0))
  const overdue = screen.getByRole('button', { name: /Vencido/ })
  expect(overdue.querySelector('strong')?.textContent).toBe(formatCurrency(51))
  fireEvent.click(overdue)
  expect(screen.getByRole('heading', { name: 'Cobros vencidos' })).toBeTruthy()
  expect(screen.getByRole('link', { name: /Estudio Sur/ }).getAttribute('href')).toBe('/settlements/asiento')
  fireEvent.click(screen.getByRole('button', { name: /Próximos 7 días/ }))
  expect(screen.getByText('Sin vencimientos en estos días')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Trimestre actual' }))
  expect(vat.getAttribute('href')).toBe('/quarters/2026-Q1')
})

it('evita inventar IVA deducible sin libros y conserva el filtro de divisa', async () => {
  setup(url => {
    if (url === '/accounting') return { config: null, revision: 0 }
    if (url === '/invoices') return [invoice, { ...invoice, id: 'b', currency: 'USD', vatAmount: 18 }]
  })
  const vat = await screen.findByRole('link', { name: /IVA del trimestre/ })
  expect(within(vat).getByText('Sin calcular')).toBeTruthy()
  expect(vat.querySelector('strong')?.textContent).toBe(formatCurrency(21))
  fireEvent.change(screen.getByRole('combobox', { name: 'Moneda' }), { target: { value: 'USD' } })
  expect(vat.querySelector('strong')?.textContent).toBe(formatCurrency(18, 'USD'))
  expect(screen.queryByText('Resultado contable')).toBeNull()
})

it('avisa de divisas inválidas sin agregarlas a los importes ni a los vencimientos en euros', async () => {
  setup(url => {
    if (url === '/accounting') return { config: null, revision: 0 }
    if (url === '/invoices') return [
      { ...invoice, id: 'b', currency: '€' }, { ...invoice, id: 'c', currency: 123 }, invoice,
    ]
    if (url === '/budgets') return [{ ...invoice, currency: 'EURO' }]
  })
  expect((await screen.findByRole('alert')).textContent).toContain('códigos de moneda')
  expect(screen.queryByRole('combobox', { name: 'Moneda' })).toBeNull()
  expect(screen.getByText('Proyección anual').nextElementSibling?.textContent).toBe(formatCurrency(121))
  expect(screen.getByText('Por cobrar').nextElementSibling?.textContent).toBe(formatCurrency(121))
  expect(screen.getByText('Facturado sin IVA').nextElementSibling?.textContent).toBe(formatCurrency(100))
})

it.each(['/invoices', '/budgets', '/invoice-schedules'])('permite reintentar si %s devuelve una lista inválida', async path => {
  let failed = true
  setup(url => {
    if (url === path && failed) return '<html>Error</html>'
    if (url === '/accounting') return { revision: 0, config: null }
  })
  expect((await screen.findByRole('alert')).textContent).toContain('cargar el resumen')
  failed = false
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await screen.findByText('Bienvenido a Facturamas')
})

it.each([{ entries: {} }, { items: [null] }])('conserva la facturación si los libros son inválidos %o', async invalid => {
  setup(url => {
    if (url === '/accounting') return { ...books, ...invalid }
    if (url === '/invoices') return [invoice]
  })
  expect((await screen.findByRole('alert')).textContent).toContain('leer los libros')
  expect(screen.getByText('Facturado sin IVA').nextElementSibling?.textContent).toBe(formatCurrency(100))
  expect(screen.queryByText('Saldos pendientes')).toBeNull()
})

it('una lectura contable fallida se distingue de un perfil nuevo y se puede reintentar', async () => {
  let failed = true
  setup(url => {
    if (url === '/accounting') {
      if (failed) throw Error('Sin conexión')
      return { revision: 0, config: null, items: [] }
    }
  })
  await screen.findByRole('alert')
  expect(screen.queryByText('Saldos pendientes')).toBeNull()
  failed = false
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await screen.findByText('Bienvenido a Facturamas')
})

it('un perfil con actividad contable sin ventas abre el resumen y no hereda respuestas tardías', async () => {
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  const first = vi.fn()
  const { rerender } = setup(async (url, id) => {
    if (id === 'primero' && url === '/invoices') {
      first()
      await pause
      return [invoice]
    }
    if (url === '/accounting') return { ...books, entries: [] }
  })
  await vi.waitFor(() => expect(first).toHaveBeenCalled())
  rerender(renderProfile('segundo'))
  await screen.findByText('Resultado contable')
  release()
  await pause
  expect(screen.queryByText('Estudio Sur')).toBeNull()
  expect(screen.queryByText('Bienvenido a Facturamas')).toBeNull()
})
