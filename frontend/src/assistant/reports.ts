import { z } from 'zod'
import { apiClient } from '../services/api'
import { formatDate, getDefaultInvoiceDates } from '../utils'
import { mentionedCurrencies, request } from './model'

const intent = z.object({
  cliente: z.string().trim().max(250),
  estado: z.enum(['all', 'issued', 'paid', 'overdue']),
  accion: z.enum(['list', 'total', 'ranking', 'zip']),
  periodo: z.enum(['all', 'month', 'lastMonth', 'quarter', 'lastQuarter', 'year', 'lastYear',
    'monthToDate', 'quarterToDate', 'yearToDate']),
  mes: z.number().int().min(1).max(12).nullable(),
  hastaMes: z.number().int().min(1).max(12).optional(),
  trimestre: z.number().int().min(1).max(4).optional(),
  anio: z.number().int().min(1900).max(2099).nullable(),
  minimo: z.number().nonnegative().finite().nullable(),
  metrica: z.enum(['total', 'base', 'vat', 'withholding']).optional(),
  moneda: z.string().regex(/^[A-Z]{3}$/).optional(),
}).refine(q => !(q.mes && q.trimestre) && (!q.hastaMes || (q.mes && q.hastaMes > q.mes))
  && (!q.anio || q.periodo === 'all')
  && (!(q.mes || q.trimestre) || ['all', 'year', 'lastYear'].includes(q.periodo)))
// Only Facturamas attaches a resolved period. The native schema strips
// unknown fields, so a model cannot choose the active profile or raw dates.
export type Intent = z.infer<typeof intent> & { resolved?: { profileId: string; from?: string; to?: string } }
type Customer = { name: string; taxId: string }
type Total = { currency: string; count: number; amount: number }
export interface ReportItem {
  id: string; profileId: string; client: Customer; number: string; status: 'paid' | 'issued'
  issueDate: string; dueDate: string; grandTotal: number; currency: string
  subtotal?: number; vatAmount?: number; withholdingAmount?: number
}
export interface Report {
  items: ReportItem[]
  totals: Total[]
  ranking: (Total & { client: Customer })[]
}

export const metrics = {
  total: { label: 'Total final con IVA menos retenciones', field: 'grandTotal' },
  base: { label: 'Base sin IVA', field: 'subtotal' },
  vat: { label: 'IVA de las ventas', field: 'vatAmount' },
  withholding: { label: 'Retenciones', field: 'withholdingAmount' },
} as const

export function dates(query: Intent, now = new Date()) {
  if (query.resolved) return { from: query.resolved.from, to: query.resolved.to }
  const { periodo, mes, anio, trimestre, hastaMes } = query
  if (periodo === 'all' && !mes && !trimestre && !anio) return {}
  const year = anio ?? now.getFullYear() - (periodo === 'lastYear' ? 1 : 0)
  const length = mes ? (hastaMes ?? mes) - mes + 1 : trimestre || /quarter/i.test(periodo) ? 3 : /month/i.test(periodo) ? 1 : 12
  const previous = periodo === 'lastMonth' || periodo === 'lastQuarter'
  const start = mes ? mes - 1 : trimestre ? (trimestre - 1) * 3
    : Math.floor(now.getMonth() / length) * length - (previous ? length : 0)
  return {
    from: getDefaultInvoiceDates(new Date(year, start, 1)).issueDate,
    to: getDefaultInvoiceDates(periodo.endsWith('ToDate') ? now : new Date(year, start + length, 0)).issueDate,
  }
}

export function singleCustomer(items: ReportItem[]) {
  const first = items[0]?.client
  return first && first.name && items.every(({ client }) =>
    first.taxId === client.taxId && first.name === client.name) ? first : null
}

export const states = { all: 'Todos los estados', issued: 'Pendientes', paid: 'Cobradas', overdue: 'Vencidas sin cobrar' }
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()
const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')

// The report endpoint only searches a customer name or tax ID. Never turn
// a line-item filter into an unrestricted report or a guessed customer.
function checkScope(question: string) {
  const text = normalize(question).replace(/["«“][^"»”]+["»”]/g, ' ').replace(/\s+/g, ' ')
  if (/\b(?:conceptos?|descripcion(?:es)?|lineas? de factura|que (?:contengan|incluyan|mencionen))\b/.test(text)
    || /\b(?:de|por|con) (?:los |el |las |la )?(?:servicios?|articulos?|productos?|mantenimiento|soporte|consultoria|diseno|programacion|alquiler|formacion|reparacion(?:es)?)\b/.test(text)) {
    throw Error('No puedo filtrar ventas por concepto. Si se trata de un cliente, escribe su nombre entre comillas.')
  }
}

// A terse reply may have no invoice-related words at all. Only match the
// entire fragment; a new request with one of these words must start afresh.
function fragment(question: string): Partial<Intent> | null {
  const phrase = question.trim().replace(/\s+/g, ' ').replace(/^[¿¡ ]+|[?!. ]+$/g, '')
    .replace(/^(?:y |de esas,? )?(?:ahora,? )?(?:s[oó]lo )?/i, '').replace(/,? por favor$/i, '')
    .replace(/^(?:lo|las) (?=de[l ]|en )/i, '')
  const text = normalize(phrase)
  const status = text.replace(/^(?:las |cuales estan )/, '')
  if (/^(?:pendientes(?: de cobro)?|impagadas|sin cobrar|sin pagar|(?:los )?que me deben)$/.test(status)) return { estado: 'issued' }
  if (/^(?:cobradas|pagadas)$/.test(status)) return { estado: 'paid' }
  if (status === 'vencidas') return { estado: 'overdue' }
  if (/^(?:sin (?:el )?iva|(?:la )?base(?: imponible)?)$/.test(text)) return { metrica: 'base' }
  if (/^(?:con (?:el )?iva|(?:el )?total final)$/.test(text)) return { metrica: 'total' }
  if (/^(?:el )?iva$/.test(text)) return { metrica: 'vat' }
  if (/^(?:(?:las )?retenciones|(?:el )?irpf)$/.test(text)) return { metrica: 'withholding' }
  if (/^(?:de )?(?:todos los (?:clientes|estados)|todas las fechas|todo el historial|sin (?:el )?filtro de fechas)$/.test(text)) return {}

  const date = text.replace(/^(?:en |de |del |durante )?(?:el )?/, '')
  if (/^(?:19|20)\d{2}$/.test(date)) return { anio: Number(date) }
  const month = date.match(/^(?:mes de )?([a-z]+)(?: (?:de )?((?:19|20)\d{2}))?$/)
  if (month && months.includes(month[1])) return { mes: months.indexOf(month[1]) + 1, anio: month[2] ? Number(month[2]) : null }
  const quarter = date.match(/^(primer|segundo|tercer|cuarto) trimestre(?: de ((?:19|20)\d{2}))?$/)
  if (quarter) return { trimestre: ['primer', 'segundo', 'tercer', 'cuarto'].indexOf(quarter[1]) + 1,
    anio: quarter[2] ? Number(quarter[2]) : null }
  const relative = date.match(/^(?:(este|pasado|ultimo) (mes|trimestre|ano)|(mes|trimestre|ano) (actual|anterior|pasado))$/)
  if (relative) {
    const current = relative[1] === 'este' || relative[4] === 'actual'
    switch (relative[2] || relative[3]) {
      case 'mes': return { periodo: current ? 'month' : 'lastMonth' }
      case 'trimestre': return { periodo: current ? 'quarter' : 'lastQuarter' }
      case 'ano': return { periodo: current ? 'year' : 'lastYear' }
    }
  }

  // Keep the literal spelling. Ambiguous names, such as a month, can be quoted.
  const client = phrase.match(/^(?:de |del cliente )(.{1,250})$/i)?.[1]
  if (!client) return null
  const quoted = client.match(/^["«“]([^"»”]+)["»”]$/)?.[1]?.trim()
  if (quoted) return { cliente: quoted }
  const name = normalize(client)
  if (!/^[\p{L}\d][\p{L}\d .,'’&-]*$/u.test(client) || !/\p{L}/u.test(client) || mentionedCurrencies(client).length ||
      /\b(?:nada|acuerdo|nuevo|que|como|donde|quien|cuant[oa]s?|cuando|cual|esas?|las?|los?|todos?|a|y|o|hasta)\b/.test(name) ||
      /\b(?:factur\w*|clientes?|presupuestos?|gastos?|iva|irpf|horas?|pendientes?|cobradas?|vencidas?|mas|menos)\b/.test(name) ||
      /\b(?:anos?|mes(?:es)?|trimestres?|semanas?|dias?|ayer|hoy|manana|(?:19|20)\d{2})\b/.test(name) ||
      name.split(' ').some(word => months.includes(word))) return null
  return { cliente: client }
}

export function reportContinuation(question: string) {
  return fragment(question) !== null
}

// Keep explicit follow-ups available to the native interpreter for combined
// filters. A complete question after "ahora" starts a separate report.
export function followUp(question: string) {
  const text = normalize(question).replace(/^[¿¡\s]*/, '')
  if (/^(?:y )?(?:ahora,? )?[¿¡ ]*(?:hola|adios|tu|gracias|ayuda|que tal|buen[oa]s?|de nada|de acuerdo)\b/.test(text)) return false
  if (/^ahora[, ¿¡]+(?:cuanto|quiero|lista|busca|muestrame|dime|dame|crea|haz|prepara)\b/.test(text)) return false
  return /^(?:y|ahora|de esas|solo (?:las|los))\b/.test(text)
}

export function refineQuestion(question: string, next: Intent, previous?: Intent): Intent {
  if (!followUp(question) && !(previous && reportContinuation(question))) return next
  if (!previous) {
    if (/^[¿¡\s]*(?:ahora|solo)\b/.test(normalize(question))) return next
    throw Error('Empieza con una consulta completa para poder concretar después.')
  }
  const text = normalize(question).replace(/["«“][^"»”]+["»”]/g, '')
  const allDates = /\b(?:todas las fechas|siempre|todo el historial|sin (?:el )?filtro de fechas)\b/.test(text)
  const allClients = /\btodos los clientes\b/.test(text)
  const allStates = /\btodos los estados\b/.test(text)
  const periodChange = allDates || next.periodo !== 'all' || !!(next.mes || next.trimestre || next.anio)
  const useYear = (next.mes || next.trimestre) && !next.anio && next.periodo === 'all'
  const resolvedYear = previous.resolved?.from?.slice(0, 4)
  const filters = {
    ...next,
    cliente: allClients ? '' : next.cliente || previous.cliente,
    estado: allStates || next.estado !== 'all' ? next.estado : previous.estado,
    minimo: next.minimo ?? previous.minimo,
    metrica: next.metrica ?? previous.metrica,
    moneda: next.moneda ?? previous.moneda,
    accion: next.accion === 'list' && previous.accion === 'ranking' && !next.cliente ? 'ranking' : next.accion,
    ...(periodChange ? {} : { periodo: previous.periodo, mes: previous.mes, hastaMes: previous.hastaMes,
      anio: previous.anio, trimestre: previous.trimestre }),
    ...(useYear ? { anio: resolvedYear ? Number(resolvedYear) : previous.anio,
      periodo: !resolvedYear && previous.periodo === 'lastYear' ? 'lastYear' as const : 'all' as const } : {}),
  }
  if (!periodChange && !allClients && !allStates && !next.cliente && next.estado === 'all'
      && !next.metrica && !next.moneda && next.minimo === null && next.accion !== 'zip') {
    throw Error('¿Qué quieres cambiar de la última consulta? Puedes concretar el periodo, el cliente, el estado o el importe.')
  }
  const result = intent.parse(filters)
  if (!periodChange && previous.resolved) return { ...result, resolved: previous.resolved }
  if (previous.resolved?.from && /\banterior\b/.test(text) && next.periodo.startsWith('last')) {
    const anchor = new Date(previous.resolved.from + 'T12:00:00')
    return { ...result, resolved: { profileId: previous.resolved.profileId, ...dates(result, anchor) } }
  }
  return result
}

export function reportCents(value?: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Faltan importes para esta consulta.')
  const cents = Math.round(value * 100)
  if (Math.abs(cents) >= 2 ** 52 || cents / 100 !== value) throw Error('Importe de ventas fuera de rango o con precisión incorrecta.')
  return cents
}

// Verify the API totals against the saved metric of every invoice before
// filtering currencies. Invalid or incomplete results must never appear as zero.
function verifyReport(report: Report, id: string, query: Intent) {
  const invalid = 'El informe no coincide con sus facturas. Revisa los datos de ventas.'
  if (!Array.isArray(report?.items)) throw Error(invalid)
  const field = metrics[query.metrica ?? 'total'].field
  const { from, to } = dates(query)
  const sums = new Map<string, { count: number; cents: number }>()
  for (const item of report.items) {
    if (item?.profileId !== id) throw Error('Perfil incorrecto.')
    const cents = reportCents(item[field])
    if (!/^[A-Z]{3}$/.test(item.currency) || (from && item.issueDate < from) || (to && item.issueDate > to)
      || (query.minimo != null && item[field]! <= query.minimo)
      || (query.estado !== 'all' && item.status !== (query.estado === 'paid' ? 'paid' : 'issued'))) throw Error(invalid)
    const sum = sums.get(item.currency) ?? { count: 0, cents: 0 }
    sum.count++
    sum.cents += cents
    if (Math.abs(sum.cents) >= 2 ** 52) throw Error(invalid)
    sums.set(item.currency, sum)
  }
  if (!Array.isArray(report.totals) || !Array.isArray(report.ranking)) throw Error(invalid)
  if (query.accion === 'ranking') {
    const ranked = new Map<string, { count: number; cents: number }>()
    for (const row of report.ranking) {
      if (!sums.has(row.currency) || !Number.isSafeInteger(row.count) || row.count < 1 || !row.client) throw Error(invalid)
      const sum = ranked.get(row.currency) ?? { count: 0, cents: 0 }
      sum.count += row.count
      sum.cents += reportCents(row.amount)
      if (!Number.isSafeInteger(sum.cents)) throw Error(invalid)
      ranked.set(row.currency, sum)
    }
    for (const [currency, sum] of sums) {
      const rank = ranked.get(currency)
      if (!rank || rank.count !== sum.count || rank.cents !== sum.cents) throw Error(invalid)
    }
  }
  for (const total of report.totals) {
    const sum = sums.get(total.currency)
    if (!sum || total.count !== sum.count || reportCents(total.amount) !== sum.cents) throw Error(invalid)
    sums.delete(total.currency)
  }
  if (sums.size) throw Error(invalid)
}

export async function readSales(id: string, query: Intent, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!id || (query.resolved && query.resolved.profileId !== id)) throw Error('Perfil incorrecto.')
  const { from, to } = dates(query)
  const { estado, cliente, minimo, metrica = 'total' } = query
  const { data: report } = await apiClient.get<Report>('/reports/invoices', {
    headers: { 'X-Profile-Id': id }, signal,
    params: { from, to, status: estado === 'all' ? undefined : estado, client: cliente || undefined,
      min: minimo ?? undefined, metric: metrica },
  })
  signal.throwIfAborted()
  verifyReport(report, id, query)
  // The API already groups by currency, including the customer ranking.
  const matches = (row: { currency: string }) => row.currency === query.moneda
  return query.moneda ? {
    items: report.items.filter(matches), totals: report.totals.filter(matches), ranking: report.ranking.filter(matches),
  } : report
}

// Ask for a second, structured interpretation only when the accounting
// router received an explicit sales question. Confirm the metric/status
// before any read so that a default amount cannot answer another question.
export function salesFilter(question: string) {
  const text = normalize(question).replace(/[¿?!.]/g, '').trim()
  if (/^(?:(?:dime|muestrame|ensename) )?(?:quien(?:es)?|que clientes) (?:me|nos) (?:deben?|adeudan?)(?: dinero)?$/.test(text)) return 'debtors'
  if (/\b(?:retencion(?:es)?|retenid[ao]s?|irpf)\b/.test(text) && /\b(?:facturas?|ventas?)\b/.test(text)
    && !/\b(?:compras?|gastos?|recibidas?|proveedores?)\b/.test(text)) return 'withholding'
}

export async function consult(id: string, question: string, signal: AbortSignal, previous?: Intent) {
  signal.throwIfAborted()
  if (previous?.resolved && previous.resolved.profileId !== id) throw Error('Perfil incorrecto.')
  checkScope(question)
  const change = previous ? fragment(question) : null
  // Keep the native validation for explicit follow-ups, but a recognised
  // fragment may only update the field named by the user.
  let parsed: Intent
  if (change) {
    if (Object.keys(change).length && followUp(question) && window.invoicesDesktop?.assistant) {
      await request(id, 'query', question, intent, signal)
    }
    parsed = intent.parse({ accion: previous?.accion === 'total' ? 'total' : 'list', cliente: '', estado: 'all', periodo: 'all',
      mes: null, anio: null, minimo: null, ...change })
  } else parsed = await request(id, 'query', question, intent, signal)
  const filter = salesFilter(question)
  if (filter === 'withholding' && parsed.metrica !== 'withholding') {
    throw Error('No he podido verificar las retenciones. Indica el periodo de las facturas emitidas.')
  }
  if (filter === 'debtors' && (parsed.estado !== 'issued' || parsed.cliente || parsed.accion !== 'ranking')) {
    throw Error('No he podido verificar la lista de clientes con facturas pendientes.')
  }
  const currencies = change?.cliente ? [] : mentionedCurrencies(question)
  if (currencies.length > 1) throw Error('Consulta una moneda o deja el importe sin moneda para ver los totales por separado.')
  const query = refineQuestion(question, { ...parsed, moneda: currencies[0] }, previous)
  const { from, to } = dates(query)
  const reference = { ...query, resolved: { profileId: id, from, to } }
  const data = await readSales(id, reference, signal)
  const { estado, cliente, minimo, metrica = 'total' } = query
  const metric = metrics[metrica]
  const filters = [states[estado], cliente || 'Todos los clientes', query.moneda,
    from && to ? 'Emisión del ' + formatDate(from) + ' al ' + formatDate(to) : 'Todas las fechas de emisión',
    minimo !== null ? 'Importe superior a ' + minimo.toLocaleString('es-ES') : ''].filter(Boolean).join(' · ')
  return { data, question, filters, query, reference, metric }
}
