import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { describe } from '../workspace/views'
import { AssetDetail, NewAsset, AdjustInventory, NewDeferral, ApplyDeferral } from './Assets'
import { Books } from './books'
import { depreciation, inventoryBalance, monthEnd } from './assetMath'
import type { Asset, Entry } from './model'

const asset: Asset = {
  id: 'm1', name: 'Monitor', start: '2024-01-29', account: '217', cost: 10100, residual: 100,
  months: 3, depreciated: 0, fiscal: 0, lastDate: '', disposed: '',
}
const deferred = { id: 'e1', kind: 'defer', date: '2025-12-31', endDate: '2026-03-01',
  memo: 'Servicios anticipados', account: '623', total: 13000 }
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
})

function open(path: string, closed: string[] = []) {
  const write = vi.fn()
  const profile = { id: 'perfil', name: 'Sociedad' } as Profile
  const data = { revision: 1, closed, config: { start: '2024-01-01' }, assets: [asset], entries: [deferred] }
  apiClient.defaults.adapter = async config => {
    if (config.method === 'post') write(JSON.parse(config.data))
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter initialEntries={[path]}><Books profile={profile} title={describe({ path }).name} setup={false}>
    <Routes>
      <Route path="/fixed-assets/new" element={<NewAsset />} />
      <Route path="/fixed-assets/:id/*" element={<AssetDetail />} />
      <Route path="/inventory/new" element={<AdjustInventory />} />
      <Route path="/deferrals/new" element={<NewDeferral />} />
      <Route path="/deferrals/:id" element={<ApplyDeferral />} />
      <Route path="*" element={<p>Listado</p>} />
    </Routes>
  </Books></MemoryRouter>)
  return write
}

const change = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } })
const submit = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

it('incluye el primer mes y corrige el redondeo acumulado en años bisiestos', () => {
  expect(monthEnd('2024-02')).toBe('2024-02-29')
  expect(depreciation(asset, '2023-12')).toBe(0)
  expect(depreciation(asset, '2024-01')).toBe(3333)
  expect(depreciation({ ...asset, depreciated: 3333 }, '2024-02')).toBe(3334)
  expect(depreciation({ ...asset, depreciated: 6667 }, '2024-12')).toBe(3333)
  expect(depreciation({ ...asset, disposed: '2024-02-29' }, '2024-12')).toBe(0)
})

it('suma el saldo de existencias desde todos los apuntes hasta la fecha, incluidas reversiones', () => {
  const entries = [
    { date: '2026-01-02', reversed: true, lines: [{ account: '300', debit: 14000, credit: 0 }] },
    { date: '2026-01-03', lines: [{ account: '310', debit: 900, credit: 0 }] },
    { date: '2026-01-04', lines: [{ account: '300', debit: 0, credit: 14000 }] },
  ] as Entry[]
  expect(inventoryBalance(entries, '300', '2026-01-03')).toBe(14000)
  expect(inventoryBalance(entries, '300', '2026-01-04')).toBe(0)
})

it('crea una ficha de inmovilizado por separado de la compra', async () => {
  const write = open('/fixed-assets/new')
  await change('Nombre del activo', asset.name)
  await change('Cuenta de inmovilizado (21)', asset.account)
  await change('Puesta en uso', asset.start)
  await change('Coste de adquisición (€)', '101')
  await change('Valor residual (€)', '1,00')
  await change('Vida útil en meses', '3')
  await submit('Crear ficha de activo')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'asset', date: asset.start, account: '217', amount: 10100, residual: 100, months: 3,
  })))
})

it('requiere amortización fiscal explícita y distingue cero de un campo vacío', async () => {
  const write = open('/fixed-assets/m1/depreciate')
  await change('Amortizar hasta', '2024-02')
  await submit('Registrar amortización')
  expect(write).not.toHaveBeenCalled()
  await change('Amortización fiscal del periodo (€)', '0')
  await submit('Registrar amortización')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'depreciate', assetId: asset.id, fiscal: 0, date: '2024-02-29',
  })))
})

it('exige un motivo de baja antes de confirmar', async () => {
  const write = open('/fixed-assets/m1/dispose')
  await submit('Confirmar baja sin contraprestación')
  expect(write).not.toHaveBeenCalled()
  await change('Motivo de la baja', 'Avería')
  await submit('Confirmar baja sin contraprestación')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'dispose', memo: 'Avería', assetId: asset.id })))
})

it('bloquea un ajuste de existencias en un trimestre cerrado y permite cambiar el periodo', async () => {
  const write = open('/inventory/new', ['2026-Q1'])
  await change('Fecha del recuento', '2026-03-31')
  await change('Valor final (€)', '115,05')
  await submit('Contabilizar variación')
  expect(write).not.toHaveBeenCalled()
  await change('Fecha del recuento', '2026-04-01')
  await submit('Contabilizar variación')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'inventory', account: '300', amount: 11505 })))
})

it('difiere únicamente a una fecha posterior', async () => {
  const write = open('/deferrals/new')
  await change('Fecha inicial', deferred.date)
  await change('Fecha de aplicación', deferred.date)
  await change('Cuenta de gasto o ingreso', '623')
  await change('Importe a diferir (€)', '130')
  await change('Concepto', deferred.memo)
  await submit('Registrar periodificación')
  expect(write).not.toHaveBeenCalled()
  await change('Fecha de aplicación', deferred.endDate)
  await submit('Registrar periodificación')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'defer', endDate: deferred.endDate, amount: 13000 })))
})

it('confirma la aplicación con el asiento y la fecha originales', async () => {
  const write = open('/deferrals/e1')
  await submit('Confirmar aplicación')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'release', date: deferred.endDate, sourceId: deferred.id })))
})
