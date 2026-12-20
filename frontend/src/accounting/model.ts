import { getDefaultInvoiceDates } from '../utils'

export interface Config {
  start: string
  activity: string
  regime: 'company' | 'professional' | 'simplified' | 'normal' | 'nonmercantile' | 'objective'
  vatReview?: boolean
  plan: 'pgc' | 'pymes'
  auto: boolean
  yearStart: number
  bank: string
}

export type Party = { id: string; name: string; taxId: string; account: string }
export type Tax = { base: number; vat: number; withholding: number; deductible: number; rate: number }
export interface Source {
  id: string
  kind: 'sale' | 'expense' | 'bank'
  date: string
  number: string
  party: string
  partyId: string
  taxId: string
  memo: string
  currency: string
  total: number
  paid: boolean
  taxes: Tax[]
  issue: string
}
export type Line = { account: string; label: string; debit: number; credit: number }
export type Allocation = { entryId: string; amount: number }
export type Kind = Source['kind'] | 'purchase' | 'manual' | 'reverse' | 'settle' | 'vat'
  | 'depreciate' | 'dispose' | 'inventory' | 'defer' | 'release' | 'result' | 'yearClose' | 'yearOpen'
export interface Asset {
  id: string
  name: string
  account: string
  start: string
  cost: number
  residual: number
  months: number
  depreciated: number
  fiscal: number
  lastDate: string
  disposed: string
}
export type Special = {
  mode: 'reverseCharge' | 'eu' | 'surcharge' | 'prorata' | 'import' | 'currency'
  reference: string
  percent?: number
  surchargeRate?: number
  surcharge?: number
  currency?: string
  foreignCents?: number
  exchange?: string
}
export interface Entry {
  matched?: boolean
  advanceId?: string
  appliedBy?: string
  special?: Special
  assetId?: string
  fiscal?: number
  endDate?: string
  released?: boolean
  id: string
  kind: Kind
  date: string
  memo: string
  number: string
  seq: number
  sourceId: string
  bankId?: string
  period: string
  fee: number
  historicPaid?: boolean
  partyId: string
  party: string
  taxId: string
  account: string
  lines: Line[]
  taxes: Tax[]
  total: number
  remaining: number
  reverses: string
  reversed: boolean
  allocations: Allocation[]
}
export type Annual = {
  start: string; end: string; next: string; profit: number; issues?: string[]
  result?: string; close?: string; open?: string; memo?: string
}
export interface Snapshot {
  nextYear?: Annual
  years?: Annual[]
  assets?: Asset[]
  revision: number
  config: Config | null
  items: Source[]
  pending: Source[]
  clients: Party[]
  suppliers: Party[]
  entries: Entry[]
  closed: string[]
  accounts: Record<string, string>
}
export type Operation =
  | { kind: 'asset'; memo: string; date: string; account: string; amount: number; residual: number; months: number }
  | { kind: 'depreciate'; assetId: string; date: string; fiscal: number }
  | { kind: 'dispose'; assetId: string; date: string; memo: string }
  | { kind: 'inventory'; date: string; account: string; amount: number; memo: string }
  | { kind: 'defer'; date: string; account: string; amount: number; endDate: string; memo: string }
  | { kind: 'release'; date: string; sourceId: string }
  | { kind: 'yearEnd'; date: string; memo: string }
  | { kind: 'setup'; config: Config }
  | { kind: 'supplier'; supplier: Omit<Party, 'id'> }
  | { kind: 'account'; account: string; memo: string }
  | { kind: 'sale'; sourceId: string; account: string; advanceId?: string }
  | { kind: 'match'; entryId: string; bankId: string }
  | { kind: 'unmatch'; entryId: string; memo: string }
  | { kind: 'manual'; date: string; memo: string; lines: Line[] }
  | { kind: 'reverse'; date: string; memo: string; reverses: string }
  | { kind: 'purchase'; date: string; number: string; memo: string; account: string; partyId: string; taxes: Tax[]; sourceId?: string; special?: Special }
  | { kind: 'expense'; sourceId: string; account: string; partyId?: string; taxes: Tax[] }
  | { kind: 'settle'; date: string; memo: string; account: string; allocations: Allocation[]; fee: number; bankId?: string }
  | { kind: 'bank'; bankId: string; account: string; memo: string }
  | { kind: 'vat' | 'close'; period: string }
  | { kind: 'reopen'; period: string; memo: string }

// The API uses integer cents. Accept the decimal comma on Spanish keyboards
// without rounding ambiguous input, thousands separators or fractional cents.
export function cents(value: string) {
  const match = /^(-?)(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) return NaN
  const result = Number(match[2] + (match[3] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(result)) return NaN
  return match[1] ? -result : result
}
export const decimal = (n: number) => (n < 0 ? '-' : '') + Math.floor(Math.abs(n) / 100) + ',' + String(Math.abs(n) % 100).padStart(2, '0')
const currency = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
export const eur = (n: number) => Number.isSafeInteger(n) ? currency.format(n / 100) : '—'
export const today = () => getDefaultInvoiceDates().issueDate
export const quarter = (date: string) => date.slice(0, 4) + '-Q' + Math.ceil(Number(date.slice(5, 7)) / 3)
export function rangeFor(period: string) {
  const [year, part] = period.split('-Q')
  const index = Number(part) - 1
  const start = ['01-01', '04-01', '07-01', '10-01'][index] ?? '01-01'
  const end = ['03-31', '06-30', '09-30', '12-31'][index] ?? '12-31'
  return { from: year + '-' + start, to: year + '-' + end }
}
export const isPurchase = (entry: Entry) => entry.kind === 'purchase' || entry.kind === 'expense'
export const isDocument = (entry: Entry) => entry.kind === 'sale' || isPurchase(entry)
export const outstanding = (entry: Entry) => isDocument(entry) && !entry.reversed && entry.remaining > 0
export const sum = <T>(list: T[], read: (item: T) => number) => list.reduce((total, item) => total + read(item), 0)
export const ascending = (a: Entry, b: Entry) => a.date.localeCompare(b.date) || a.seq - b.seq
export const entryNames: Record<Kind, string> = {
  depreciate: 'Amortización', dispose: 'Baja de activo', inventory: 'Ajuste de existencias',
  defer: 'Periodificación', release: 'Aplicación de periodificación',
  result: 'Resultado del ejercicio', yearClose: 'Cierre anual', yearOpen: 'Apertura del ejercicio',
  sale: 'Venta', purchase: 'Recibida', expense: 'Gasto', manual: 'Manual', reverse: 'Reversión',
  bank: 'Banco', settle: 'Cobro o pago', vat: 'Liquidación de IVA',
}

export function asSnapshot(data: Snapshot): Snapshot {
  if (!Number.isSafeInteger(data?.revision)) throw Error('Revisión de datos incorrecta.')
  // Go encodes nil slices as null.
  return { ...data, assets: data.assets ?? [], items: data.items ?? [], pending: data.pending ?? [], clients: data.clients ?? [],
    suppliers: data.suppliers ?? [], closed: data.closed ?? [], accounts: data.accounts ?? {},
    entries: (data.entries ?? []).map(entry => ({
      ...entry, lines: entry.lines ?? [], taxes: entry.taxes ?? [], allocations: entry.allocations ?? [],
    })).sort(ascending) }
}
