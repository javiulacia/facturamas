import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { Books } from './books'
import { initialSpecial, specialAmounts } from './specialAmounts'
import { SpecialPurchases } from './SpecialPurchases'

const example = { ...initialSpecial, reference: 'Factura original', base: '100', rate: '21', deductible: '12,60' }

it.each(['reverseCharge', 'eu'] as const)('separa autorrepercusión y pago al proveedor en %s', mode => {
  const { summary, warning } = specialAmounts({ ...example, mode })
  expect(warning).toBe('')
  expect(summary).toEqual({ special: { mode, reference: example.reference }, total: 10000,
    tax: { base: 10000, rate: 21, vat: 2100, deductible: 1260, withholding: 0 } })
})

it('calcula el recargo en céntimos y no deduce cuota', () => {
  const { summary } = specialAmounts({ ...example, mode: 'surcharge', surchargeRate: '5,20' })
  expect(summary).toMatchObject({ special: { surchargeRate: 5.2, surcharge: 520 }, total: 12620, tax: { deductible: 0 } })
})

it('aplica la prorrata sobre la cuota redondeada y redondea una fracción de céntimo', () => {
  const input = { ...example, mode: 'prorata' as const, base: '0,05', rate: '10', percent: '50' }
  expect(specialAmounts(input).summary).toMatchObject({ total: 6, tax: { vat: 1, deductible: 1 } })
  expect(specialAmounts({ ...input, percent: '50,5' }).warning).not.toBe('')
  expect(specialAmounts({ ...input, percent: '101' }).warning).not.toBe('')
})

it('registra solo el pago de IVA del DUA, sin sumar la base', () => {
  const { summary } = specialAmounts({ ...example, mode: 'import' })
  expect(summary).toMatchObject({ tax: { base: 10000, vat: 2100, deductible: 1260 }, total: 2100 })
})

it('convierte divisa a céntimos de euro con hasta ocho decimales y sin IVA', () => {
  const input = { ...example, mode: 'currency' as const, currency: 'usd', foreign: '1,00', exchange: '1,00500000' }
  expect(specialAmounts(input).summary).toEqual({
    tax: { base: 101, vat: 0, rate: 0, deductible: 0, withholding: 0 }, total: 101,
    special: { reference: input.reference, mode: input.mode, foreignCents: 100, exchange: '1.00500000', currency: 'USD' },
  })
  expect(specialAmounts({ ...input, exchange: '1,00499999' }).summary?.total).toBe(100)
  for (const exchange of ['0', '1e5', '12.3.4', '0,123456789', '-1', '123456789012']) {
    expect(specialAmounts({ ...input, exchange }).warning).not.toBe('')
  }
  expect(specialAmounts({ ...input, currency: 'EUR' }).warning).not.toBe('')
  expect(specialAmounts({ ...input, foreign: '1,001' }).warning).not.toBe('')
})

it('rechaza tipos imposibles, exceso de precisión e IVA deducible superior al soportado', () => {
  for (const rate of ['0', '100,01', '-1', '0.001', '5e0']) {
    expect(specialAmounts({ ...example, rate }).warning).not.toBe('')
    expect(specialAmounts({ ...example, mode: 'surcharge', surchargeRate: rate }).warning).not.toBe('')
  }
  expect(specialAmounts({ ...example, deductible: '21,01' }).warning).not.toBe('')
})

const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
})

function open() {
  const write = vi.fn()
  const profile = { id: 'perfil', name: 'Sociedad' } as Profile
  const data = { revision: 1, closed: ['2026-Q1'], config: { start: '2024-01-01' }, suppliers: [
    { id: 'one', name: 'Proveedor', taxId: 'Uno', account: '400' },
    { id: 'two', name: 'Agencia', taxId: 'Dos', account: '4100001' },
  ] }
  apiClient.defaults.adapter = async config => {
    if (config.method === 'post') write(JSON.parse(config.data))
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  render(<MemoryRouter><Books profile={profile} title="Compra especial" setup={false}>
    <SpecialPurchases />
  </Books></MemoryRouter>)
  return write
}

const change = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } })
const submit = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

it('limita el DUA a acreedores 410 y exige justificante, periodo abierto y confirmación', async () => {
  const write = open()
  await change('Proveedor', 'one')
  await change('Tipo de operación', 'import')
  expect(screen.queryByRole('option', { name: /Proveedor · Uno/ })).toBeNull()
  await change('Acreedor del DUA', 'two')
  await change('Número de DUA', 'D-1')
  await change('Cuenta de cargo', '629')
  await change('Concepto', 'Liquidación')
  await change('Fecha', '2026-03-31')
  await change('Base aduanera (€)', '100,00')
  await change('Tipo de IVA (%)', '21')
  await change('Cuota deducible (€)', '11')
  await submit('Registrar IVA de importación')
  expect(write).not.toHaveBeenCalled()
  await change('Fecha', '2026-04-01')
  await submit('Registrar IVA de importación')
  expect(write).not.toHaveBeenCalled()
  await change('Referencia del justificante', 'DUA 100')
  await submit('Registrar IVA de importación')
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'purchase', partyId: 'two', number: 'D-1', account: '629', date: '2026-04-01',
    taxes: [{ base: 10000, rate: 21, vat: 2100, deductible: 1100, withholding: 0 }],
    special: { mode: 'import', reference: 'DUA 100' },
  })))
})

it('reinicia los tipos y cuotas al cambiar de modalidad', async () => {
  open()
  await change('Tipo de IVA (%)', '21')
  await change('Cuota deducible (€)', '11')
  await change('Tipo de operación', 'currency')
  expect(screen.queryByLabelText('Tipo de IVA (%)')).toBeNull()
  await change('Tipo de operación', 'eu')
  expect((screen.getByLabelText('Tipo de IVA (%)') as HTMLInputElement).value).toBe('')
  expect((screen.getByLabelText('Cuota deducible (€)') as HTMLInputElement).value).toBe('')
})
