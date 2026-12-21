import { formatDate, getDefaultInvoiceDates } from '../utils'
import type { Lookup } from './domain/lookup'
import { dates, metrics, states, type Intent } from './domain/sales'
import { readSales, reportCents } from './reports'

const periodHint = 'Elige primero un mes, trimestre o año de ventas para compararlo con el anterior.'

// Require the entire request to refer to the prior period. A comparison
// containing a different client, amount or metric must not lose that filter.
function target(question: string, mode?: string) {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[¿?¡!,.;]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:y |ahora )?(?:por favor )?(?:(?:puedes|podrias|quiero) )?/, '').replace(/ por favor$/, '')
  const link = text.replace(/^(?:compara(?:r|me|lo|la|las|los|rlo|rla|do|da)?|ponlo al lado|(?:que |la )?(?:variacion|diferencia)(?: hay| hubo)?|cuanto (?:ha cambiado|vario)) /, '')
  if (link === text && /^del? /.test(link)) return null
  const match = link.match(/^(?:con|respecto a|frente a|contra|de)(?:l| el)? (?:(mes|trimestre|ano|periodo) )?(?:anterior|pasado|previo)$/)
  if (match) return match[1] ?? 'periodo'
  if (/^compara\w*\b/.test(text) || ((mode === 'compare' || link !== text) && /\b(?:anterior|previo|pasado)\b/.test(text))) {
    throw Error('Para mantener los filtros de ventas, pide «Compáralo con el anterior». Si quieres cambiar algún filtro, indícalo antes.')
  }
  return null
}

function periods(query: Intent, unit: string) {
  const { from, to } = dates(query)
  if (!from || !to) throw Error(periodHint)
  const [year, month] = from.split('-').map(Number)
  const [, endMonth, day] = to.split('-').map(Number)
  const length = query.periodo === 'yearToDate' ? 12 : query.periodo === 'quarterToDate' ? 3 : endMonth - month + 1
  const kind = length === 1 ? 'mes' : length === 3 ? 'trimestre' : length === 12 ? 'ano' : null
  if (!kind || (month - 1) % length || (unit !== 'periodo' && unit !== kind)) throw Error(periodHint)
  const calendar = (m: number, d: number) => getDefaultInvoiceDates(new Date(year, m - 1, d)).issueDate
  const start = calendar(month - length, 1)
  if (start < '1900-01-01' || from !== calendar(month, 1) || to < from || to > calendar(month + length, 0)) throw Error(periodHint)
  const partial = to !== calendar(month + length, 0)
  // An elapsed period uses matching calendar days, clamped to the last
  // existing date of the reference month (e.g. 29 February -> 28 February).
  const last = partial ? Math.min(day, new Date(year, endMonth - length, 0).getDate()) : 0
  const end = partial ? calendar(endMonth - length, last) : calendar(month, 0)
  return { current: { from, to }, prior: { from: start, to: end }, partial }
}

function decimal(cents: bigint, signed = false) {
  const n = cents < 0n ? -cents : cents
  const sign = cents < 0n ? '−' : signed && cents > 0n ? '+' : ''
  return sign + (n / 100n).toLocaleString('es-ES') + ',' + String(n % 100n).padStart(2, '0')
}

function difference(delta: bigint, base: bigint, currency: string) {
  const amount = decimal(delta, true) + ' ' + currency
  if (base <= 0n) return amount
  const magnitude = delta < 0n ? -delta : delta
  const rate = (magnitude * 10_000n + base / 2n) / base
  return amount + ' · ' + decimal(delta < 0n ? -rate : rate, true) + ' %'
}

export async function compareSales(profileId: string, question: string, signal: AbortSignal,
  previous: Intent, mode?: string): Promise<Lookup | null> {
  signal.throwIfAborted()
  const unit = target(question, mode)
  if (!unit) return null
  if (previous.resolved && previous.resolved.profileId !== profileId) throw Error('Perfil incorrecto.')
  const { current, prior, partial } = periods(previous, unit)
  const read = async (period: typeof current) => {
    const report = await readSales(profileId, { ...previous, resolved: { profileId, ...period } }, signal)
    return new Map(report.totals.map(row => [row.currency, BigInt(reportCents(row.amount))]))
  }
  const [values, baseline] = await Promise.all([read(current), read(prior)])
  signal.throwIfAborted()
  const currencies = new Set([...values.keys(), ...baseline.keys()])
  const range = ({ from, to }: typeof current) => formatDate(from) + ' – ' + formatDate(to)
  const rows: Lookup['rows'] = []
  for (const currency of [...currencies].sort()) {
    // Missing currency in a verified, complete report means no matching invoices.
    const amount = values.get(currency) ?? 0n
    const base = baseline.get(currency) ?? 0n
    rows.push(
      { label: range(current), value: decimal(amount) + ' ' + currency, to: '/invoices' },
      { label: range(prior), value: decimal(base) + ' ' + currency, to: '/invoices' },
      { label: 'Diferencia', value: difference(amount - base, base, currency) },
    )
  }
  const detail = ['Facturas emitidas', previous.cliente || 'Todos los clientes', states[previous.estado], previous.moneda,
    previous.minimo != null && 'Importe superior a ' + previous.minimo.toLocaleString('es-ES'),
    previous.estado !== 'all' && 'Importes completos según el estado actual, incluso si hay pagos parciales.',
    (partial || current.to >= getDefaultInvoiceDates().issueDate) && 'Periodo en curso o incompleto.',
    !rows.length && 'Sin facturas del ' + range(current) + ' ni del ' + range(prior) + '.',
  ].filter(Boolean).join(' · ')
  return { title: 'Comparativa de ventas · ' + metrics[previous.metrica ?? 'total'].label, detail, rows }
}
