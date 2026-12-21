import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Client, Invoice, Profile } from '../types'
import { invoiceSources, isRepeat } from './repeatInvoice'

const profileId = 'a'.repeat(24)
const address = { address: 'Calle Nueva 1', city: 'Madrid', postalCode: '28001', country: 'ES', email: 'demo@example.test' }
const profile: Profile = {
  ...address, id: profileId, key: 'demo', name: 'Servicios', taxId: 'B00000001', type: 'company', isDefault: true,
  defaultCurrency: 'EUR', defaultVat: 21, defaultWithholding: 0, defaultSeries: 'N',
}
const client: Client = { ...address, id: 'b'.repeat(24), profileId, name: 'Taller Norte, S.L.', taxId: 'B00000002' }
const other = { ...client, name: 'Taller Sur', id: 'c'.repeat(24), taxId: 'B00000003' }
const line = {
  description: 'Diseño', quantity: 2, unitPrice: 50, vat: 21, withholding: 0,
  subtotal: 100, vatAmount: 21, withholdingAmount: 0, lineTotal: 121,
}
const original: Invoice = {
  id: 'd'.repeat(24), profileId, number: 'TN-2026-00028', issueDate: '2026-12-01', dueDate: '2027-01-05',
  emitter: { ...profile, profileId, profileType: profile.type, phone: '', iban: '' },
  client: { ...client, address: 'Dirección antigua' }, currency: 'EUR', status: 'paid', billingUnit: 'hours',
  lines: [line], subtotal: 100, vatAmount: 21, withholdingAmount: 0, grandTotal: 121,
  notes: 'Datos que no se repiten', pdfFilename: 'privado.pdf',
}
const january = { ...original, id: 'e'.repeat(24), number: 'TN-2027-00001', issueDate: '2027-01-01' }
const december = { ...original, id: 'f'.repeat(24), number: 'TN-2026-00029', issueDate: '2026-12-31' }
const latest = 'Repite la última factura de Taller Norte'
const previous = 'Hazle a Taller Norte la misma factura que el mes pasado'
const byNumber = 'Duplica la factura TN-2026-00028'

function fixtures(invoices: Invoice[] = [original], clients: Client[] = [client, other]) {
  const post = vi.spyOn(apiClient, 'post').mockRejectedValue(new Error('POST no permitido'))
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async path => {
    if (path === '/invoices') return { data: invoices }
    if (path === '/clients') return { data: clients }
    throw Error('Lectura inesperada')
  })
  return { get, post }
}

const ask = (question: string, selected = profile) => invoiceSources(selected, question, new AbortController().signal)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2027, 0, 12, 12))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('only reads the selected profile, returning a copy with the current client and without old payment details', async () => {
  const { get, post } = fixtures()
  const { signal } = new AbortController()
  const [result] = await invoiceSources(profile, latest, signal)
  const config = { signal, headers: { 'X-Profile-Id': profileId } }
  expect(get.mock.calls).toEqual([['/invoices', config], ['/clients', config]])
  expect(post).not.toHaveBeenCalled()
  expect(result.client.address).toBe(client.address)
  expect(result.lines).toEqual([line])
  expect(result.lines[0]).not.toBe(line)
  expect(result.grandTotal).toBe(original.grandTotal)
  for (const key of ['dueDate', 'notes', 'pdfFilename', 'emitter']) expect(result).not.toHaveProperty(key)
})

it.each([
  [latest, [january.number]],
  ['¿Puedes repetir la última factura del cliente Taller Norte?', [january.number]],
  ['Haz una factura igual a la última de Taller Norte', [january.number]],
  ['Haz una factura para el cliente Taller Norte como la última', [january.number]],
  ['Haz una factura como la TN-2026-00028', [original.number]],
  [previous, [december.number, original.number]],
  ['Hazme la misma factura para Taller Norte que el mes anterior', [december.number, original.number]],
  ['Copia la última factura de Taller Norte del mes pasado', [december.number]],
  ['Repite la factura del mes pasado de Taller Norte', [december.number, original.number]],
  [byNumber, [original.number]],
  ['Por favor, copia la factura n.º 28 de Taller Norte.', [original.number]],
  ['Vuelve a hacer la factura tn-2026-00028', [original.number]],
  ['Repite la factura 28 de Taller Sur', []],
  ['Repite la factura de Taller N', []],
])('honors all criteria in %s', async (question, numbers) => {
  const otherClient = { ...january, id: '8'.repeat(24), number: 'TN-2027-00002', client: other, issueDate: '2027-01-11' }
  fixtures([original, otherClient, january, { ...original, issueDate: '2026-11-30', number: 'TN-2026-00027' }, december])
  expect(isRepeat(question)).toBe(true)
  expect((await ask(question)).map(row => row.number)).toEqual(numbers)
})

it('does not confuse a series beginning with NUM with the word número', async () => {
  const num = { ...original, id: '7'.repeat(24), number: 'NUM00028' }
  fixtures([original, num])
  const result = await ask('Repite la factura NUM00028')
  expect(result.map(item => item.number)).toEqual([num.number])
})

it('keeps same-day ties and sequence collisions for explicit selection', async () => {
  const second = { ...original, id: '7'.repeat(24), number: 'OT-00028' }
  fixtures([original, second])
  expect(await ask(latest)).toHaveLength(2)
  expect(await ask('Repite la factura 28')).toHaveLength(2)
  expect(await ask(byNumber)).toHaveLength(1)
})

it('never selects by name when two tax IDs share it, and can disambiguate by NIF or number', async () => {
  const twin = { ...other, name: client.name }
  fixtures([original, { ...january, client: twin }], [client, twin])
  await expect(ask(latest)).rejects.toThrow('varios clientes')
  expect((await ask('Repite la última factura de NIF B-00000002'))[0].number).toBe(original.number)
  expect((await ask(byNumber))[0].client.id).toBe(client.id)
})

it('allows an old snapshot without id only for one verified tax ID and preserves all lines and taxes', async () => {
  const self = { ...profile, type: 'self_employed' as const }
  const retained = { ...line, withholding: 15, withholdingAmount: 15, lineTotal: 106 }
  fixtures([{ ...original, emitter: { ...original.emitter!, profileType: self.type }, client: { ...client, id: undefined },
    billingUnit: 'days', lines: [line, retained], subtotal: 200, vatAmount: 42, withholdingAmount: 15, grandTotal: 227 }])
  const [result] = await ask(latest, self)
  expect(result.client.id).toBe(client.id)
  expect(result.billingUnit).toBe('days')
  expect(result.lines).toEqual([line, retained])
  expect(result.grandTotal).toBe(227)
})

it('refuses to truncate more than ten plausible sources', async () => {
  const invoices: Invoice[] = Array.from({ length: 10 }, (_, n) => ({
    ...original, id: String(n).repeat(24), number: 'T-' + n,
  }))
  fixtures(invoices)
  expect(await ask(previous)).toHaveLength(10)
  invoices.push(original)
  await expect(ask(previous)).rejects.toThrow('10')
})

it.each([
  ['wrong profile', { profileId: '9'.repeat(24) }],
  ['different emitter type', { emitter: { ...original.emitter!, profileType: 'self_employed' as const } }],
  ['other emitter', { emitter: { ...original.emitter!, taxId: other.taxId } }],
  ['currency change', { currency: 'USD' }],
  ['client mismatch', { client: { ...client, id: other.id } }],
  ['service quantity would change', { billingUnit: 'service' as const }],
  ['withholding would disappear', { lines: [{ ...line, withholding: 15 }] }],
  ['empty description', { lines: [{ ...line, description: '' }] }],
  ['invalid amount', { lines: [{ ...line, unitPrice: Infinity }] }],
  ['unit price unsupported by form', { lines: [{ ...line, unitPrice: 50.001 }] }],
  ['line breaks lost in form', { lines: [{ ...line, description: 'Diseño\nweb' }] }],
  ['line tax mismatch', { lines: [{ ...line, vatAmount: 20.99 }] }],
  ['invoice total mismatch', { grandTotal: 120.99 }],
  ['missing subtotal', { subtotal: undefined }],
  ['malformed date', { issueDate: '2026-02-29' }],
] as const)('rejects %s instead of using an older invoice', async (_, patch) => {
  fixtures([original, { ...january, ...patch } as Invoice])
  await expect(ask(latest)).rejects.toThrow()
})

it('rejects foreign clients before filtering', async () => {
  fixtures([original], [client, { ...other, profileId: '9'.repeat(24) }])
  await expect(ask(latest)).rejects.toThrow('perfil')
})

it('declines changes and unsupported filters without broadening the search or requesting data', async () => {
  const { get } = fixtures()
  for (const question of [latest + ' pero cambia la fecha', previous + ' con 50 euros', 'Duplica la factura de este año',
    'Repite la factura', 'Repite la última factura nº', 'Copia la factura 28 sin IVA', 'Repite la factura 28 del trimestre pasado']) {
    expect(isRepeat(question)).toBe(true)
    await expect(ask(question)).rejects.toThrow('sin cambios')
  }
  for (const question of ['Enséñame la última factura', 'Haz una factura para Taller Norte', 'Repite el presupuesto']) {
    expect(isRepeat(question)).toBe(false)
  }
  expect(get).not.toHaveBeenCalled()
})

it('checks cancellation both before reading and after a late response', async () => {
  const { get } = fixtures()
  const controller = new AbortController()
  const start = () => invoiceSources(profile, previous, controller.signal)
  const request = start()
  controller.abort()
  await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  await expect(start()).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).toHaveBeenCalledTimes(2)
})

it('allows a reference to the previous client only with a unique, verified tax ID', async () => {
  const { get } = fixtures([original, { ...december, client: other }])
  const prompt = 'Hazle a este cliente la misma factura que el mes pasado'
  await expect(ask(prompt)).rejects.toThrow('único cliente')
  expect(get).not.toHaveBeenCalled()
  const items = await invoiceSources(profile, prompt, new AbortController().signal, client.taxId)
  expect(items.map(i => i.number)).toEqual([original.number])
})
