import { formatDate } from '../utils'
import { sum, type Entry, type Snapshot } from './model'
import { accountLink, fiscalYear, inRange, link, specialNames, taxes, type Dates, type Grid } from './reportData'

export const exerciseDates = (year: number, month: number) => fiscalYear(month, year + '-12-31')
export const yearLabel = (year: number, month: number) => month === 1 ? String(year) : year + '/' + (year + 1)

function operatingEntries(data: Snapshot, dates: Dates) {
  const technical = new Set(data.entries.filter(e => e.kind === 'yearClose' || e.kind === 'result').map(e => e.id))
  return data.entries.filter(e => inRange(e.date, dates) && !technical.has(e.id) && !technical.has(e.reverses))
}

// These are pre-closing movements. Include this year's opening once, never a
// previous year's closing balance in addition to that opening.
export function statements(data: Snapshot, dates: Dates) {
  const entries = operatingEntries(data, dates)
  const values = new Map<string, number>()
  let postedDepreciation = 0
  let fiscalDepreciation = 0
  for (const e of entries) {
    if (e.kind === 'depreciate' || (e.kind === 'reverse' && e.assetId)) {
      postedDepreciation += sum(e.lines.filter(l => l.account === '681'), l => l.debit - l.credit)
      fiscalDepreciation += e.fiscal ?? 0
    }
    for (const item of e.lines) {
      if (e.kind === 'yearOpen' && /^[67]/.test(item.account)) continue
      values.set(item.account, (values.get(item.account) ?? 0) + item.debit - item.credit)
    }
  }
  let income = 0, expense = 0, assets = 0, liabilities = 0, equity = 0, tax = 0
  const lines = [...values.keys()].sort().map(code => {
    const net = values.get(code)!
    let amount = net
    let label = 'Por clasificar'
    if (code.startsWith('7')) {
      label = 'Ingresos'
      amount = -net
      income += amount
    } else if (code.startsWith('6')) {
      label = 'Gastos'
      expense += net
      if (code.startsWith('630')) tax += net
    } else if (/^1[0-3]/.test(code)) {
      label = 'Patrimonio neto'
      amount = -net
      equity += amount
    } else if (/^[23]/.test(code) || (/^[45]/.test(code) && net >= 0)) {
      label = 'Activo'
      assets += net
    } else if (/^[145]/.test(code)) {
      label = 'Pasivo'
      amount = -net
      liabilities += amount
    }
    return { code, label, amount }
  })
  const result = income - expense
  return { lines, assets, equity, liabilities, income, expense, tax, result, netEquity: equity + result,
    difference: assets - equity - result - liabilities, available: !!entries.length, opening: entries.some(e => e.kind === 'yearOpen'),
    unmapped: lines.filter(row => row.label === 'Por clasificar'), postedDepreciation, fiscalDepreciation }
}

type Statement = ReturnType<typeof statements>
export function comparison(data: Snapshot, year: number, mode: 'Balance' | 'Pérdidas y ganancias') {
  const month = data.config!.yearStart
  const dates = exerciseDates(year, month)
  const current = statements(data, dates)
  const past = statements(data, exerciseDates(year - 1, month))
  const table: Grid = { headings: ['Partida', 'Cuenta', 'Denominación', yearLabel(year, month), yearLabel(year - 1, month), 'Variación'], rows: [] }
  function amounts(a: number, b: number) {
    return [current.available ? a : '—', past.available ? b : '—', current.available && past.available ? a - b : '—']
  }
  function subtotal(label: string, value: (s: Statement) => number) {
    table.rows.push([label, '', '', ...amounts(value(current), value(past))])
  }
  function section(label: string) {
    const accounts = (s: Statement) => new Map(s.lines.filter(line => line.label === label).map(line => [line.code, line.amount]))
    const a = accounts(current), b = accounts(past)
    const codes = [...new Set([...a.keys(), ...b.keys()])].sort()
    for (const code of codes) {
      table.rows.push([label, accountLink(code), data.accounts[code] ?? '', ...amounts(a.get(code) ?? 0, b.get(code) ?? 0)])
    }
  }
  if (mode === 'Balance') {
    section('Activo')
    subtotal('Total activo', s => s.assets)
    section('Pasivo')
    subtotal('Total pasivo', s => s.liabilities)
    section('Patrimonio neto')
    subtotal('Resultado del ejercicio', s => s.result)
    subtotal('Total patrimonio neto', s => s.netEquity)
    subtotal('Patrimonio y pasivo', s => s.netEquity + s.liabilities)
    section('Por clasificar')
    subtotal('Diferencia', s => s.difference)
  } else {
    section('Ingresos')
    subtotal('Total ingresos', s => s.income)
    section('Gastos')
    subtotal('Total gastos', s => s.expense)
    subtotal('Resultado antes de la cuenta 630', s => s.result + s.tax)
    subtotal('Resultado del ejercicio', s => s.result)
  }
  return { current, past, table, dates }
}

export function vatReport(data: Snapshot, dates: Dates) {
  const { sales, purchases, input, output, assessed } = taxes(data, dates)
  const groups = new Map<string, { side: string; rate: number; base: number; vat: number; deductible: number; assessed: number; surcharge: number }>()
  for (const row of [...sales, ...purchases]) {
    const side = row.sale ? row.advance || 'Expedidas' : row.entry.special ? specialNames[row.entry.special.mode] : 'Recibidas y gastos'
    const key = side + '/' + row.rate
    const group = groups.get(key) ?? { side, rate: row.rate, base: 0, vat: 0, deductible: 0, assessed: 0, surcharge: 0 }
    group.base += row.base
    group.vat += row.vat
    group.deductible += row.deductible
    group.assessed += row.assessed
    group.surcharge += row.surcharge
    groups.set(key, group)
  }
  const table: Grid = { headings: ['Operación', 'Tipo', 'Base', 'Cuota', 'Deducible', 'Autorrepercutido', 'Recargo'], rows: [...groups.values()].map(g =>
    [g.side, g.rate.toLocaleString('es-ES') + ' %', g.base, g.vat, g.deductible, g.assessed, g.surcharge]) }
  return { table, input, output, assessed }
}

// Use actual payment lines, never the projected withholding on a document.
// Reversals carry the same line order, with debit and credit interchanged.
export type Classification = '111' | '115' | 'Pendiente'
export type Choices = Record<string, Classification>
export function paymentTaxes(data: Snapshot, dates: Dates, choices: Choices) {
  const byId = new Map(data.entries.map(e => [e.id, e]))
  const items: { key: string; entry: Entry; label: string; amount: number; model: Classification }[] = []
  let received = 0, other = 0
  for (const entry of operatingEntries(data, dates)) {
    if (entry.kind === 'yearOpen') continue
    const payment = entry.reverses ? byId.get(entry.reverses) : entry
    const matched = payment?.kind === 'settle'
    const references = matched ? payment.allocations.map(a => byId.get(a.entryId)).filter(e => e && e.kind !== 'sale') : []
    let purchase = -1
    entry.lines.forEach((line, index) => {
      if (line.account.startsWith('473') && matched) received += line.debit - line.credit
      if (/^(400|410)/.test(line.account)) purchase++
      if (!line.account.startsWith('4751')) return
      if (!matched) { other++; return }
      const key = payment.id + '/' + index
      const doc = references[purchase]
      const label = doc ? [doc.number, doc.party, doc.taxId].filter(Boolean).join(' · ') : payment.memo
      items.push({ key, entry, label, amount: line.credit - line.debit, model: choices[key] ?? 'Pendiente' })
    })
  }
  const total = (model: Classification) => sum(items.filter(item => item.model === model), item => item.amount)
  const table: Grid = {
    headings: ['Fecha', 'Asiento', 'Tipo', 'Documento y perceptor', 'Modelo', 'Retención practicada'],
    rows: items.map(({ entry, label, model, amount }) =>
      [formatDate(entry.date), link(entry), entry.reverses ? 'Reversión' : 'Pago', label, model, amount]),
  }
  return { received, items, other, total, table }
}
