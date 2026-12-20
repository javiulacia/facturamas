import { formatDate } from '../utils'
import { decimal, entryNames, sum, type Entry, type Snapshot } from './model'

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

export function taxes(data: Snapshot, dates: Dates) {
  // A reversal already carries signed values. Its date can fall outside
  // the original period, so classify against the full journal before slicing.
  const kinds = new Map(data.entries.map(e => [e.id, e.kind]))
  const rows = data.entries.filter(e => inRange(e.date, dates)).flatMap(e =>
    e.taxes.map(t => ({ ...t, entry: e, sale: (e.reverses ? kinds.get(e.reverses) : e.kind) === 'sale' })))
  const sales = rows.filter(t => t.sale)
  const purchases = rows.filter(t => !t.sale)
  const output = sum(sales, t => t.vat)
  const input = sum(purchases, t => t.deductible)
  return { sales, purchases, output, input }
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
      const row: Cell[] = [formatDate(e.date), link(e), entryNames[e.kind], accountLink(l.account),
        l.label || e.memo, l.debit, l.credit]
      if (account) {
        balance += l.debit - l.credit
        row.push(balance)
      }
      return row
    })),
  }
}
