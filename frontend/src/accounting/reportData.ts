import { formatDate } from '../utils'
import { advanceLabel } from './advances'
import { decimal, entryNames, rangeFor, sum, type Entry, type Snapshot, type Special } from './model'

export interface Dates { from: string; to: string }
export function fiscalYear(start: number, asOf: string): Dates {
  const year = Number(asOf.slice(0, 4)) - Number(Number(asOf.slice(5, 7)) < start)
  const day = new Date(Date.UTC(year + 1, start - 1, 0))
  return { from: year + '-' + String(start).padStart(2, '0') + '-01', to: day.toISOString().slice(0, 10) }
}

export const inRange = (date: string, range: Dates) => date >= range.from && date <= range.to

export function balances(data: Snapshot, { from, to }: Dates) {
  const rows = new Map(Object.keys(data.accounts).sort().map(code => [code,
    { code, name: data.accounts[code], opening: 0, debit: 0, credit: 0, ending: 0 }]))
  for (const entry of data.entries) {
    if (entry.date > to) continue
    for (const line of entry.lines) {
      const row = rows.get(line.account)
      if (!row) throw Error('Cuenta sin identificar.')
      if (entry.date < from) row.opening += line.debit - line.credit
      else { row.debit += line.debit; row.credit += line.credit }
      row.ending += line.debit - line.credit
    }
  }
  return [...rows.values()]
}

export const specialNames: Record<Special['mode'], string> = {
  reverseCharge: 'Inversión del sujeto pasivo', eu: 'Adquisición intracomunitaria',
  surcharge: 'Recargo de equivalencia', prorata: 'Prorrata', import: 'IVA de importación · DUA',
  currency: 'Compra en divisa',
}
export const selfAssessed = (s?: Special) => s?.mode === 'reverseCharge' || s?.mode === 'eu'
export const manualVAT = (data: Snapshot) => !!data.config?.vatReview || data.config?.regime === 'objective'
export function specialDetail(s: Special) {
  switch (s.mode) {
    case 'currency': return decimal(s.foreignCents ?? 0) + ' ' + s.currency + ' × ' + s.exchange?.replace('.', ',') + ' EUR/' + s.currency
    case 'surcharge': return 'Recargo del ' + s.surchargeRate?.toLocaleString('es-ES') + ' %'
    case 'prorata': return 'Deducción del ' + (s.percent ?? 0) + ' %'
    case 'import': return 'Base aduanera informativa. Solo se registra la cuota del DUA.'
    default: return 'IVA autorrepercutido. Solo se paga la base al proveedor.'
  }
}

export function taxes(data: Snapshot, dates: Dates) {
  // A reversal already carries signed values. Its date can fall outside
  // the original period, so classify against the full journal before slicing.
  const byId = new Map(data.entries.map(e => [e.id, e]))
  const rows = data.entries.filter(e => inRange(e.date, dates)).flatMap(e =>
    e.taxes.map((t, i) => ({ ...t, entry: e, sale: (e.reverses ? byId.get(e.reverses)?.kind : e.kind) === 'sale',
      advance: advanceLabel(byId.get(e.reverses) ?? e),
      assessed: selfAssessed(e.special) ? t.vat : 0,
      surcharge: i === 0 ? e.special?.surcharge ?? 0 : 0,
    })))
  const sales = rows.filter(t => t.sale)
  const purchases = rows.filter(t => !t.sale)
  // Self-assessed VAT belongs to purchases. It adds to 477 without
  // introducing a fictitious sale or inflating the payable amount.
  const assessed = sum(purchases, t => t.assessed)
  const output = sum(sales, t => t.vat) + assessed
  const input = sum(purchases, t => t.deductible)
  return { sales, purchases, output, input, assessed }
}

export function quarterStatus(data: Snapshot, period: string) {
  const dates = rangeFor(period)
  const { output, input, assessed } = taxes(data, dates)
  const rows = balances(data, dates)
  const pending = data.pending.filter(s => !s.date || !Number.isFinite(Date.parse(s.date)) || inRange(s.date, dates))
  const items = data.entries.filter(e => inRange(e.date, dates))
  const settled = items.find(e => e.kind === 'vat' && !e.reversed)
  const vat = rows.filter(r => /^(472|477)/.test(r.code))
  const needsVAT = !settled && vat.some(r => r.debit !== r.credit)
  const debit = sum(rows, r => r.debit)
  const credit = sum(rows, r => r.credit)
  const recordedOutput = sum(vat.filter(r => r.code.startsWith('477')), r => r.credit - r.debit)
  const recordedInput = sum(vat.filter(r => r.code.startsWith('472')), r => r.debit - r.credit)
  const differs = !settled && (output !== recordedOutput || input !== recordedInput)
  return { dates, output, input, assessed, pending, items, settled, needsVAT, debit, credit, differs, recordedOutput, recordedInput }
}

// All numeric cells are cents. Never pass user-entered text as a number.
export type Cell = string | number | { text: string; to: string }
export type Grid = { headings: string[]; rows: Cell[][] }
export const link = (entry: Entry) => ({ text: String(entry.seq), to: '/journal/' + entry.id })
export const accountLink = (code: string) => ({ text: code, to: '/ledger/' + code })
const textOf = (cell: Cell) => typeof cell === 'object' ? cell.text : cell

export function csv(table: Grid) {
  function field(cell: Cell) {
    const value = textOf(cell)
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) throw Error('Importe fuera de rango.')
      return decimal(value)
    }
    const clean = value.replace(/[\u0000-\u001f]/g, ' ')
    const prefix = /^\s*[=+\-@＝＋－＠]/.test(clean) ? "'" : ''
    return '"' + prefix + clean.replace(/"/g, '""') + '"'
  }
  return '\uFEFF' + [table.headings, ...table.rows].map(row => row.map(field).join(';')).join('\r\n') + '\r\n'
}

export function journalGrid(entries: Entry[], account = '', opening = 0): Grid {
  let balance = opening
  const headings = ['Fecha', 'Asiento', 'Tipo', 'Cuenta', 'Concepto', 'Debe', 'Haber']
  if (account) headings.push('Saldo')
  return {
    headings,
    rows: entries.flatMap(e => e.lines.filter(l => !account || l.account === account).map(l => {
      const type = e.special ? entryNames[e.kind] + ' · ' + specialNames[e.special.mode] : advanceLabel(e) || entryNames[e.kind]
      const row: Cell[] = [formatDate(e.date), link(e), type, accountLink(l.account),
        l.label || e.memo, l.debit, l.credit]
      if (account) {
        balance += l.debit - l.credit
        row.push(balance)
      }
      return row
    })),
  }
}
