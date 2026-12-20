import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { apiClient } from '../services/api'
import { describe } from '../workspace/views'
import { TabContext } from '../workspace/refresh'
import type { Profile } from '../types'
import AccountingPage from './AccountingPage'
import { accountingRoutes } from './routes'
import { cents, decimal, quarter, rangeFor, type Entry, type Snapshot, type Source } from './model'
import { balances, csv, fiscalYear, journalGrid, taxes } from './reportData'
import { quarterStatus } from './Quarters'

const profile = { id: 'a'.repeat(24), name: 'Perfil del piloto', type: 'company', taxId: 'DEMO' } as Profile
const sale: Entry = {
  id: 'sale-A', kind: 'sale', date: '2026-03-20', memo: 'Servicios', number: 'F-01',
  seq: 1, sourceId: 'doc-1', partyId: 'client-A', party: 'Cliente', taxId: 'TEST', account: '705',
  lines: [
    { account: '430', label: '', debit: 121000, credit: 0 },
    { account: '705', label: '', debit: 0, credit: 100000 },
    { account: '477', label: '', debit: 0, credit: 21000 },
  ],
  taxes: [{ base: 100000, vat: 21000, rate: 21, withholding: 0, deductible: 0 }],
  total: 121000, remaining: 121000, reverses: '', reversed: false, allocations: [], period: '2026-Q1', fee: 0,
}
const bank: Source = {
  id: 'bank-1', kind: 'bank', date: sale.date, number: 'B', memo: 'Transferencia', currency: 'EUR', total: 49900,
  party: '', partyId: '', taxId: '', issue: '', paid: false, taxes: [],
}
const data: Snapshot = {
  config: { start: '2026-01-01', activity: 'Servicios', regime: 'company', plan: 'pgc', bank: '572', yearStart: 1, auto: false },
  accounts: { '430': 'Clientes', '477': 'IVA repercutido', '705': 'Servicios', '572': 'Banco' },
  closed: [], revision: 3, entries: [sale], pending: [bank], items: [bank], clients: [],
  suppliers: [{ id: 'supplier-A', name: 'Proveedor', taxId: 'NIF', account: '410' }],
}
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
  vi.restoreAllMocks()
})
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

function open(path: string, read = () => data, write = vi.fn()) {
  const report = vi.fn()
  apiClient.defaults.adapter = async config => {
    expect(config.headers.get('X-Profile-Id')).toBe(profile.id)
    expect(config.url).toBe('/accounting')
    if (config.method === 'post') write(JSON.parse(config.data))
    return { data: read(), status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<TabContext.Provider value={{ active: true, report }}>
    <MemoryRouter initialEntries={[path]}><Routes>
      {accountingRoutes.map(route => <Route key={route} path={route} element={<AccountingPage profile={profile} />} />)}
    </Routes></MemoryRouter>
  </TabContext.Provider>)
  return { write, report }
}

it('reconoce rutas de contabilidad en marcadores y pestañas', () => {
  for (const route of accountingRoutes) {
    const path = route.replace(':id', 'test-1')
    expect(describe({ path }).path).toBe(path)
  }
})

it('convierte euros a céntimos sin redondear valores ambiguos ni decimales sobrantes', () => {
  for (const text of ['1,001', '5e4', '0.009', '1.000,00', '1 234', '', '9007199254740992']) expect(cents(text)).toBeNaN()
  expect(cents('17,01')).toBe(1701)
  expect(cents('17.1')).toBe(1710)
  expect(decimal(-17)).toBe('-0,17')
})

it('conserva los saldos iniciales en Mayor y el signo de las reversiones en otro trimestre', () => {
  const reversal: Entry = { ...sale, id: 'revert', kind: 'reverse', date: '2026-04-04', period: '2026-Q2', reverses: sale.id, seq: 2,
    lines: sale.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })),
    taxes: [{ ...sale.taxes[0], base: -100000, vat: -21000 }] }
  const snapshot = { ...data, entries: [{ ...sale, reversed: true }, reversal] }
  const second = rangeFor('2026-Q2')
  expect(fiscalYear(3, '2024-01-20')).toEqual({ from: '2023-03-01', to: '2024-02-29' })
  expect(quarter('2026-03-31')).toBe('2026-Q1')
  expect(taxes(snapshot, rangeFor('2026-Q1')).output).toBe(21000)
  expect(taxes(snapshot, second).output).toBe(-21000)
  expect(balances(snapshot, second).find(a => a.code === '430')).toMatchObject({ opening: 121000, credit: 121000, ending: 0 })
  expect(journalGrid([reversal], '430', 121000).rows[0][7]).toBe(0)
})

it('identifica pendientes, descuadres y liquidación del periodo', () => {
  expect(quarterStatus(data, '2026-Q1')).toMatchObject({ pending: [bank], needsVAT: true, differs: false, debit: 121000, credit: 121000 })
  const changed = { ...data, pending: [], entries: [{ ...sale, taxes: [] }] }
  expect(quarterStatus(changed, '2026-Q1')).toMatchObject({ pending: [], differs: true })
})

it('protege fórmulas y conserva los céntimos negativos en CSV', () => {
  const text = csv({ headings: ['Tercero', 'Importe'], rows: [['\t=1;"x"', -12], ['+2', 225]] })
  expect(text).toContain('"\' =1;""x""";-0,12')
  expect(text).toContain('"\'+2";2,25')
  expect(() => csv({ headings: ['Total'], rows: [[Infinity]] })).toThrow()
})

it('propone activar la contabilidad solo en el perfil actual y deja las ventas en revisión por defecto', async () => {
  const { write } = open('/journal', () => ({ ...data, config: null }))
  fireEvent.click(await screen.findByText('Configurar contabilidad'))
  await screen.findByText('Activar contabilidad')
  change('Actividad principal', 'Servicios informáticos')
  fireEvent.click(button('Activar contabilidad'))
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'setup', config: expect.objectContaining({ regime: 'company', auto: false, activity: 'Servicios informáticos' }),
  })))
})

it('impide apuntes descuadrados, conserva borrador y exige revisar cambios en otra pestaña', async () => {
  let snapshot = data
  const { write, report } = open('/journal/new', () => snapshot)
  await screen.findByText('Registrar asiento')
  change('Concepto', 'Apertura')
  fireEvent.change(screen.getAllByLabelText('Cuenta')[0], { target: { value: '572' } })
  fireEvent.change(screen.getAllByLabelText('Cuenta')[1], { target: { value: '430' } })
  fireEvent.change(screen.getAllByLabelText('Debe')[0], { target: { value: '50,12' } })
  expect(button('Registrar asiento').disabled).toBe(true)
  fireEvent.change(screen.getAllByLabelText('Haber')[1], { target: { value: '50.12' } })
  expect(report).toHaveBeenCalledWith(true, undefined)
  expect(button('Registrar asiento').disabled).toBe(false)
  snapshot = { ...data, revision: 4 }
  fireEvent.click(button('Actualizar'))
  await screen.findByText('He revisado los cambios')
  expect(button('Registrar asiento').disabled).toBe(true)
  expect(screen.getByDisplayValue('Apertura')).toBeTruthy()
  fireEvent.click(button('He revisado los cambios'))
  fireEvent.click(button('Registrar asiento'))
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    revision: 4, kind: 'manual', requestId: expect.any(String),
    lines: [expect.objectContaining({ account: '572', debit: 5012 }), expect.objectContaining({ account: '430', credit: 5012 })],
  })))
})

it('guarda una recibida desglosada sin asumir la deducibilidad', async () => {
  const { write } = open('/purchases/new')
  await screen.findByText('Registrar factura')
  fireEvent.change(screen.getByRole('combobox', { name: /Proveedor/ }), { target: { value: 'supplier-A' } })
  change('Número de factura', 'F-2')
  change('Concepto', 'Material')
  change('Base', '100')
  expect(screen.getByDisplayValue('21,00')).toBeTruthy()
  change('Deducible', '22')
  expect(button('Registrar factura').disabled).toBe(true)
  change('Deducible', '')
  fireEvent.click(button('Registrar factura'))
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'purchase', partyId: 'supplier-A', taxes: [{ base: 10000, rate: 21, vat: 2100, withholding: 0, deductible: 0 }],
  })))
})

it('concilia un cobro parcial cuando el neto coincide con el banco tras la comisión', async () => {
  const { write } = open('/accounting/bank-1')
  await screen.findByText('Confirmar conciliación')
  change('Aplicar a F-01', '500')
  expect(button('Confirmar conciliación').disabled).toBe(true)
  change('Comisión (€)', '1,00')
  fireEvent.click(button('Confirmar conciliación'))
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'settle', bankId: bank.id, fee: 100, allocations: [{ entryId: sale.id, amount: 50000 }],
  })))
})

const year = { start: '2024-01-01', end: '2024-12-31', next: '2025-01-01', profit: 90000 }
it('oculta el cierre anual si el servidor comunica incidencias', async () => {
  open('/year-end', () => ({ ...data, nextYear: { ...year, issues: ['Falta revisar una cuota.'] } }))
  await screen.findByText('Falta revisar una cuota.')
  expect(screen.queryByRole('button', { name: /Cerrar ejercicio/ })).toBeNull()
})

it('requiere copia, revisión, nota y confirmación para el cierre anual', async () => {
  const { write } = open('/year-end', () => ({ ...data, pending: [], nextYear: year }))
  const name = 'Cerrar ejercicio y abrir el siguiente'
  const save = await screen.findByRole('button', { name })
  expect(button(name).disabled).toBe(true)
  change('Nota del cierre', 'Comprobado')
  for (const item of screen.getAllByRole('checkbox')) fireEvent.click(item)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(save)
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(save)
  await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'yearEnd', date: year.end, memo: 'Comprobado', revision: data.revision,
  })))
  expect(confirm).toHaveBeenCalledTimes(2)
})
