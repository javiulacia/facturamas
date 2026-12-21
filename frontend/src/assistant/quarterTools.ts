import { isDocument, quarter, rangeFor, today, type Snapshot } from '../accounting/model'
import { cents, currencyOf, documentDay } from '../pages/dashboardForecast'
import { openBalances, quarterMetrics } from '../pages/dashboardMetrics'
import { apiClient } from '../services/api'
import type { Invoice, Profile } from '../types'
import { formatCurrency, formatDate } from '../utils'
import { ledgerRows, readBooks } from './accountingTools'
import { accountingIntent, accountingPeriod } from './accountingToolsQuery'
import type { Lookup } from './LookupAnswer'
import { mentionedCurrencies } from './model'

export type QuarterContext = { metric: 'overview' | 'vat' | 'result' | 'balance'; period: string; currency: string }
type Request = { quarter: QuarterContext; reference?: string }
type Row = Lookup['rows'][number] & { amount?: number }
const titles = { overview: 'Resumen trimestral', vat: 'IVA trimestral', result: 'Resultado contable', balance: 'Saldos pendientes' }
const validPeriod = /^(19|20)\d{2}-Q[1-4]$/

function earlier(period: string) {
  const part = Number(period.slice(-1))
  const year = Number(period.slice(0, 4))
  return part === 1 ? (year - 1) + '-Q4' : year + '-Q' + (part - 1)
}

const relative = /^(?:trimestre )?(?:anterior|previo|pasado)$/
const part = /(?:(?:primer|segundo|tercer|cuarto) trimestre|[1-4] *(?:(?:º|°|er|o) *)?(?:trimestre|t)|(?:trimestre|t|q) *[1-4])/
const year = /(?:(?: (?:de |del )?|[-/])(?:ano )?(?:19|20)\d{2}| del ano (?:pasado|anterior))?/
const named = /(?:este|ese|mismo|ultimo|pasado|anterior) trimestre|trimestre(?: actual| en curso| anterior| pasado| previo)?/
const dates = new RegExp('\\b(?:(?:19|20)\\d{2}[-/]q[1-4]|' + part.source + year.source +
  '|' + named.source + '|anterior|previo|pasado)\\b', 'g')

function resolveDate(text: string, current: string, previous?: string): string | undefined {
  if (!previous && !text.includes('trimestre') && relative.test(text)) return undefined
  if (relative.test(text) || text === 'anterior trimestre') return earlier(previous ?? current)
  if (text === 'ese trimestre' || text === 'mismo trimestre') return previous
  const range = accountingPeriod(text, 'vat')
  return range ? quarter(range.from) : undefined
}

// Balances cover all open documents. Match the whole question to avoid dropping
// a date, counterparty or amount while answering from the entire profile.
function wantsBalances(text: string) {
  const subject = text.replace(/^(?:y )?(?:(?:que|cuanto|cuantos|cuanto dinero|dime|muestrame|ver|consulta) )?(?:(?:tengo|tenemos|me queda|nos queda|hay|son|es) )?(?:los |el |mis )?/, '')
    .replace(/ hoy$/, '')
  if (/^(?:saldos?|(?:cobros?|pagos?)(?: y (?:cobros?|pagos?))?) pendientes?$/.test(subject)) return true
  const items = subject.replace(/^(?:saldos? |importes? )?(?:pendientes? )?/, '').split(' y ')
  return items.length <= 2 && /^(?:de|por|a) /.test(items[0])
    && items.every(item => /^(?:(?:de|por|a) )?(?:cobrar|pagar|cobro|pago)$/.test(item))
}

function wantsOverview(words: string) {
  const subject = words.replace(/^(?:y )?(?:(?:me haces|hazme|haz|dame|muestrame|ensename|quiero ver|quiero|dime|ver) )?/, '')
    .replace(/ (?:de|del|en|el|en el)$/, '')
  return /^(?:un |el )?resumen(?: general| trimestral)?$/.test(subject)
    || /^(?:(?:un |el )?resumen de )?(?:como (?:vamos|va|voy|fue|nos va|nos ha ido|ha ido)|que tal (?:va|vamos|fue))$/.test(subject)
}

function parse(question: string, previous: QuarterContext | undefined, current: string, fallback: string): Request | null {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[¿?¡!,.:]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b([1-4]t|t[1-4]|q[1-4])(\d{4})\b/g, '$1 $2')
    .replace(/^(?:hola|buenas(?: tardes| noches)?|buenos dias) /, '').replace(/^por favor | por favor$/g, '')
  if (/\b(?:factur\w*|ventas?|clientes?|asientos?|sin iva|con iva|que es|que significa|como se|como puedo|como consulto|para que|ayuda)\b/.test(text)) return null
  const codes = mentionedCurrencies(text)
  if (codes.length > 1) return null
  const clean = text.replace(/(?:\ben )?(?:[€$£]|\b(?:eur|euros?|usd|dolares?|gbp|libras?|chf|jpy|cad|mxn|ars|cny|brl|aud|cop)\b)/g, ' ').trim()
  const currency = codes[0] ?? previous?.currency ?? fallback

  if (wantsBalances(clean)) {
    return { quarter: { metric: 'balance', period: current, currency } }
  }

  const periods = [...clean.matchAll(dates)].map(match => match[0])
  const compare = /\b(?:compara(?:lo|la|me|r|do|da|cion|tiva)?|variacion|frente a|respecto al?|ponlo al lado|vs)\b/.test(clean)
  if (periods.length > (compare ? 2 : 1)) return null
  const subject = clean.replace(dates, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:y )?(?:compara(?:lo|la|me|r|do|da)?|(?:que )?variacion hubo|ponlo al lado)\b/, '').trim()
  const words = subject.replace(/\b(?:situacion|libros|diario)\b/g, ' ').replace(/\s+/g, ' ').trim()
  const tool = accountingIntent(words)
  let metric: QuarterContext['metric'] | undefined
  if (tool === 'vat' || tool === 'result' || /^(?:y )?(?:el )?resultado$/.test(words)) {
    metric = tool === 'vat' ? 'vat' : 'result'
    if (!accountingPeriod(words + ' trimestre', metric)) return null
  } else if (wantsOverview(words)) {
    metric = 'overview'
  } else if (!subject || subject.split(' ').every(word => /^(?:y|en|de|del|el|al|la|con|vs|frente|a|respecto|comparacion|comparativa)$/.test(word))) {
    metric = previous?.metric ?? (compare && periods.length === 2 ? 'overview' : undefined)
  }
  if (!metric || metric === 'balance') return null
  if (!periods.length && (compare || !/\bresumen trimestral\b/.test(text)
    && (!previous || !/\b(?:iva|resultado|beneficio)\b/.test(text)))) return null

  // "Anterior" belongs to the last successful turn, even for an old quarter.
  const anchor = previous?.period
  const period = compare && periods.length === 1 ? anchor
    : periods.length ? resolveDate(periods[0], current, anchor) : anchor ?? current
  if (!period || !validPeriod.test(period)) return null
  const reference = compare ? resolveDate(periods[periods.length - 1], current, period) : undefined
  if (compare && (!reference || !validPeriod.test(reference) || reference === period)) return null
  return { quarter: { metric, period, currency }, reference }
}

async function invoices(profileId: string, signal: AbortSignal) {
  // Unlike readDashboard, this GET doesn't first POST to issue overdue schedules.
  const { data } = await apiClient.get<Invoice[]>('/invoices', { signal, headers: { 'X-Profile-Id': profileId } })
  signal.throwIfAborted()
  if (!Array.isArray(data) || data.some(i => !i?.id || i.profileId !== profileId ||
    !['issued', 'paid'].includes(i.status) || !currencyOf(i.currency) || !documentDay(i.issueDate) ||
    (i.dueDate && !documentDay(i.dueDate)) || typeof i.client?.name !== 'string' ||
    [i.subtotal, i.vatAmount, i.withholdingAmount, i.grandTotal].some(n => !Number.isFinite(n) || Math.abs(cents(n)) >= 2 ** 52))) {
    throw Error('No se pudieron verificar las facturas del perfil.')
  }
  return data
}

function amount(label: string, n: number, currency: string, to?: string): Row {
  if (!Number.isSafeInteger(n) || Math.abs(n) >= 2 ** 52) throw Error('Importe fuera de rango.')
  return { label, amount: n, value: formatCurrency(n / 100, currency), to }
}

function balances(sales: Invoice[], books: Snapshot, currency: string, fallback: string, day: string): Lookup {
  if (books.entries.some(e => isDocument(e) && !Number.isSafeInteger(e.remaining))) {
    throw Error('Revisa los saldos pendientes en Cobros y pagos.')
  }
  const b = openBalances(sales, books, currency, fallback, day)
  const to = b.ledger ? '/settlements' : '/invoices'
  const detail = ['A ' + formatDate(day) + ' · ' + currency + ' · Todos los periodos.',
    b.ledger ? 'Cobros y pagos del Diario tras pagos parciales.' : 'Facturas pendientes por su importe completo. Sin saldo contable de pagos en esta moneda.']
  const rows = [
    amount('Por cobrar', b.total, currency, to),
    amount('Vencido', b.overdue.total, currency, to),
    amount('Vence en los próximos 7 días', b.soon.total, currency, to),
  ]
  if (b.ledger) {
    rows.push(amount('Por pagar', b.payable.total, currency, to))
    if (b.historic) detail.push('Se excluyen ' + b.historic + ' pagos históricos pendientes de confirmar.')
    if (b.pending) detail.push('Cifras provisionales. Operaciones por revisar en Contabilidad (' + b.pending + ').')
  }
  return { title: titles.balance, detail: detail.join(' '), rows }
}

function periodSummary({ metric, currency }: QuarterContext, period: string, sales: Invoice[], books: Snapshot, fallback: string, day: string) {
  const dates = rangeFor(period)
  const name = period.slice(-1) + 'T ' + period.slice(0, 4)
  const detail = [name + ' · ' + formatDate(dates.from) + ' – ' + formatDate(dates.to) + '.']
  if (dates.from > day) detail.push('Trimestre futuro.')
  else if (dates.to >= day) detail.push('Trimestre en curso. Cifras provisionales.')
  const rows: Row[] = []
  if (metric === 'overview') {
    const { sales: s } = quarterMetrics(sales, null, period, currency, fallback)
    detail.push('Ventas por fecha de emisión (' + s.count + (s.count === 1 ? ' factura).' : ' facturas).'))
    rows.push(amount('Facturado sin IVA', s.base, currency, '/invoices'),
      amount('IVA de las ventas', s.vat, currency, '/invoices'),
      amount('Retenciones', s.withholding, currency, '/invoices'),
      amount('Total de facturas', s.total, currency, '/invoices'))
  }
  if (currency !== 'EUR') detail.push('Los libros están en EUR. No se convierten importes entre monedas.')
  else if (!books.config) {
    detail.push('Activa la contabilidad para ver el IVA de los libros y el resultado.')
    rows.push({ label: 'Configuración contable', value: 'Abrir', to: '/accounting-setup' })
  } else if (dates.to < books.config.start) detail.push('Los libros empiezan el ' + formatDate(books.config.start) + '.')
  else {
    detail.push('Los datos contables proceden del Diario.')
    if (dates.from < books.config.start) detail.push('Periodo parcial. Libros desde el ' + formatDate(books.config.start) + '.')
    if (metric !== 'vat') rows.push(...ledgerRows(books, 'result', dates, detail))
    if (metric !== 'result') {
      const vat = ledgerRows(books, 'vat', dates, detail)
      rows.push(...vat.filter(r => !rows.some(other => other.label === r.label)))
    }
  }
  return { name, rows, detail: [...new Set(detail)].join(' ') }
}

function difference(n: number, base: number, currency: string) {
  const delta = n - base
  const sign = delta > 0 ? '+' : ''
  const change = sign + amount('', delta, currency).value
  if (base <= 0) return change
  const percent = (BigInt(Math.abs(delta)) * 10000n + BigInt(base) / 2n) / BigInt(base)
  return change + ' · ' + (delta < 0 ? '−' : sign) + (percent / 100n).toLocaleString('es-ES') +
    ',' + String(percent % 100n).padStart(2, '0') + ' %'
}

export async function quarterTool(profile: Profile, question: string, signal: AbortSignal,
  previous?: QuarterContext, _mode?: string): Promise<{ result: Lookup; quarter: QuarterContext } | null> {
  signal.throwIfAborted()
  if (previous && (!validPeriod.test(previous.period) || !/^[A-Z]{3}$/.test(previous.currency)
    || !Object.prototype.hasOwnProperty.call(titles, previous.metric))) return null
  const day = today()
  const fallback = currencyOf(profile.defaultCurrency)
  const request = parse(question, previous, quarter(day), fallback)
  if (!request) return null
  const { quarter: context, reference } = request
  const { metric, period, currency } = context
  if (!profile.id || !/^[a-f0-9]{24}$/.test(profile.id) || !fallback || !/^[A-Z]{3}$/.test(currency)) {
    throw Error('Revisa el perfil y su moneda.')
  }
  if (currency !== 'EUR' && (metric === 'vat' || metric === 'result')) {
    throw Error('Los libros están en EUR. ¿Quieres consultar el trimestre en euros?')
  }
  const [books, sales] = await Promise.all([
    readBooks(profile.id, signal),
    metric === 'overview' || metric === 'balance' ? invoices(profile.id, signal) : [],
  ])
  signal.throwIfAborted()
  if (metric === 'balance') return { quarter: context, result: balances(sales, books, currency, fallback, day) }
  const now = periodSummary(context, period, sales, books, fallback, day)
  const title = titles[metric]
  if (!reference) return { quarter: context, result: { title, detail: currency + ' · ' + now.detail, rows: now.rows } }

  const base = periodSummary(context, reference, sales, books, fallback, day)
  const rows: Row[] = []
  for (const label of new Set([...now.rows, ...base.rows].map(r => r.label))) {
    const a = now.rows.find(row => row.label === label)
    const b = base.rows.find(row => row.label === label)
    if (a) rows.push({ ...a, label: label + ' · ' + now.name })
    if (b) rows.push({ ...b, label: label + ' · ' + base.name })
    if (a?.amount !== undefined && b?.amount !== undefined) {
      rows.push({ label: 'Variación de ' + label.toLowerCase(), value: difference(a.amount, b.amount, currency) })
    }
  }
  const detail = [currency, now.detail, base.detail, 'Se compara con ' + base.name + '. Porcentaje solo con referencia positiva.'].join(' · ')
  return { quarter: context, result: { title: 'Comparativa trimestral · ' + title, detail, rows } }
}
