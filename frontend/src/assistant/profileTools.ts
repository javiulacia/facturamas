import { currencyOf, documentDay } from '../pages/dashboardForecast'
import { apiClient } from '../services/api'
import type { Budget, Client, InvoiceSchedule } from '../types'
import { formatCurrency, formatDate, getDefaultInvoiceDates } from '../utils'
import type { Lookup as Result } from './LookupAnswer'
import type { Report, ReportItem } from './reports'

type BudgetFilter = 'abiertos' | 'enviados' | 'aceptados' | 'borradores'
type Lookup =
  | { name: 'Clientes'; term: string }
  | { name: 'Factura por número'; number: string }
  | { name: 'Presupuestos'; state: BudgetFilter }
  | { name: 'Programaciones' }

type Row = Result['rows'][number]
const objectId = /^[a-f0-9]{24}$/
const limit = 20

function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ').trim()
}

// Only route complete read requests. In particular, "facturas de [cliente]" and
// "crea una factura" belong to reports and drafts, respectively.
function lookup(question: string): Lookup | null {
  const subject = normalize(question)
    .replace(/^[¿¡\s]+|[?!.]+$/g, '')
    .replace(/^por favor,? |,? por favor$/g, '')
    .replace(/^(?:me )?(?:puedes|podrias|quiero|quisiera|necesito) /, '')
    .replace(/^(?:(?:busca|localiza|encuentra|muestra|enseña|consulta|lista|buscar|localizar|encontrar|mostrar|consultar|listar)(?:me)?|dime|dame|ver|saber) /, '')
    .replace(/^(?:donde (?:esta|encuentro)|cual es|cuales son|quien es|cuando (?:es|sera|se emite)) /, '')
    .replace(/^(?:a |al )?(?:el |la |los |las |mis |un |una )?/, '')
    .trim()

  const number = subject.replace(/^esta (?:pagada|cobrada) (?:la )?/, '')
    .match(/^factura\s+(?:(?:numero|num\.?|n\.?o) |(?:n\.?[º°]|#) *)?([a-z0-9][a-z0-9._/-]*\d|\d)$/)?.[1]
  if (number) return { name: 'Factura por número', number }

  const client = subject.match(/^(?:(?:ficha|datos|correo|email|nif|cif) del )?cliente (.+)$/)?.[1]
  if (client && !/\b(?:facturas?|presupuestos?|cobros?|gastos?|iva|pendientes?|vencidas?|debe|deuda|facturado|facturacion)\b/.test(client)) {
    const term = client.replace(/^(?:(?:con |por )?(?:nif|cif|nombre|correo|email)|llamad[ao]|que se llama)[: ]+/, '')
      .replace(/^[«"']|[»"']$/g, '').trim()
    if (term && /[\p{L}\d]/u.test(term)) return { name: 'Clientes', term }
  }

  if (/^presupuesto(?:s)? (?:que )?(?:tengo |tienes |estan? )?pendientes? de (?:aceptacion|respuesta)$/.test(subject)) {
    return { name: 'Presupuestos', state: 'enviados' }
  }
  const list = subject.replace(/^que /, '').replace(/ (?:tengo|hay)$/, '')
  if (list === 'borradores de presupuesto') return { name: 'Presupuestos', state: 'borradores' }
  const state = list.match(/^presupuestos (?:(?:que )?(?:tengo|hay|estan|siguen|(?:me )?quedan) )?(.+)$/)?.[1]
  if (state === 'abiertos' || state === 'aceptados' || state === 'borradores') return { name: 'Presupuestos', state }
  if (state === 'enviados' || state === 'pendientes de respuesta') return { name: 'Presupuestos', state: 'enviados' }

  const recurring = list.replace(/^(?:proximas?|siguientes?) /, '')
  if (/^(?:programacion(?:es)?|facturas? (?:programadas?|recurrentes?))(?: (?:tengo|hay))?(?: activas?)?$/.test(recurring)
      || /^facturas (?:tengo|estan|hay) programadas$/.test(recurring)) return { name: 'Programaciones' }
  return null
}

export function profileTool(question: string): string | null {
  return lookup(question)?.name ?? null
}

function verified<T extends { profileId?: string }>(data: T[] | null, profileId: string): T[] {
  if (data === null) return [] // An empty Go slice can be encoded as null.
  if (!Array.isArray(data) || data.some(item => item?.profileId !== profileId)) {
    throw Error('No se pudo verificar el perfil de los resultados.')
  }
  return data
}

function response(title: string, detail: string, rows: Row[]): Result {
  const count = rows.length > limit ? 'Primeros ' + limit + ' de ' + rows.length + '. '
    : rows.length ? '' : 'Sin coincidencias en este perfil. '
  return { title, detail: count + detail, rows: rows.slice(0, limit) }
}

function link(path: string, id?: string, edit = false) {
  return id && objectId.test(id) ? '/' + path + '/' + id + (edit ? '/edit' : '') : undefined
}

function amount(item: Budget | ReportItem) {
  const code = currencyOf(item.currency, '')
  return code && item.grandTotal != null && Number.isFinite(item.grandTotal)
    ? formatCurrency(item.grandTotal, code) : 'Importe sin verificar'
}

const field = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const taxKey = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[\s.,\p{Pd}]/gu, '')
const words = (value: string) => normalize(value).match(/[\p{L}\p{N}]+/gu) ?? []

function matchesName(name: string, parts: string[]) {
  const tokens = words(name)
  // Match a joined trade name or initials (e.g. "S.L." and "SL") only
  // across whole words. A fragment must not straddle two unrelated words.
  const wholeWords = (joined: string) => tokens.some((token, index) => {
    if (!joined.startsWith(token)) return false
    let span = token
    for (let i = index + 1; i < tokens.length && span.length < joined.length; i++) span += tokens[i]
    return span === joined
  })
  // Keep short initials and numbers exact. Every word in the request must
  // match, but the order of the surnames or business name may differ.
  return wholeWords(parts.join('')) || parts.every(part => wholeWords(part) ||
    (part.length >= 3 && !/\d/.test(part) && tokens.some(token => token.includes(part))))
}

export async function findCustomers(profileId: string, term: string, signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted()
  if (!objectId.test(profileId)) throw Error('Selecciona un perfil válido.')
  const query = field(term).normalize('NFC')
  const parts = words(query)
  if (parts.join('').length < 3) {
    return { title: 'Clientes', detail: 'Escribe al menos tres letras o cifras del nombre, el NIF o el correo completo.', rows: [] }
  }
  const { data } = await apiClient.get<Client[] | null>('/clients', { signal, headers: { 'X-Profile-Id': profileId } })
  signal.throwIfAborted()
  const records = verified(data, profileId)
  // Count across the entire profile before filtering or truncating. A second
  // spelling of the same NIF can belong to a record with another legal name.
  const counts = new Map<string, number>()
  const tax = taxKey(query)
  const requestedEmail = query.includes('@') ? query.toLowerCase() : ''
  const matches: { row: Row; key: string; taxId: string }[] = []
  for (const client of records) {
    const taxId = field(client.taxId)
    const key = taxKey(taxId)
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
    const name = field(client.name)
    const email = field(client.email)
    if (!name) continue
    const matched = requestedEmail
      ? email.normalize('NFC').toLowerCase() === requestedEmail
      : key === tax || matchesName(name, parts)
    if (!matched) continue
    const row = {
      label: name, value: [taxId, email].filter(Boolean).join(' · '),
      to: link('clients', field(client.id), true),
    }
    matches.push({ row, key, taxId })
  }
  const result = response('Clientes', 'Coincidencias por nombre, NIF o correo.', matches.map(match => match.row))
  for (const { row, key, taxId } of matches.slice(0, limit)) {
    if (!/^[\p{L}\p{N}]+$/u.test(key) || counts.get(key) !== 1) continue
    if (matches.length === 1) result.customerTaxId = taxId
    else row.customerTaxId = taxId
  }
  if (result.rows.some(row => row.customerTaxId)) {
    result.detail += ' Elige el cliente antes de continuar.'
  } else if (matches.length && !result.customerTaxId) {
    result.detail += ' Revisa las fichas para identificar al cliente con un NIF único.'
  }
  return result
}

function invoices(records: ReportItem[], number: string) {
  const sequence = /^\d+$/.test(number) ? number.replace(/^0+(?=\d)/, '') : ''
  const matches = records.filter(invoice => {
    if (!sequence) return normalize(invoice.number) === number
    const suffix = invoice.number.match(/(?:^|[-/])0*(\d+)$/)?.[1]
    return suffix === sequence
  })
  return response('Factura por número', sequence ? 'Secuencia ' + sequence + ' en todas las series.' : 'Número completo, incluida la serie.',
    matches.map(invoice => ({
      label: invoice.number + ' · ' + invoice.client.name,
      value: [invoice.status === 'paid' ? 'Cobrada' : invoice.status === 'issued' ? 'Pendiente' : 'Estado sin verificar', amount(invoice)].join(' · '),
      to: link('invoices', invoice.id),
    })))
}

const budgetStates = { draft: 'Borrador', sent: 'Enviado', accepted: 'Aceptado' }
function budgets(records: Budget[], state: BudgetFilter) {
  const selected = { abiertos: '', borradores: 'draft', enviados: 'sent', aceptados: 'accepted' }[state]
  const rows: Row[] = []
  for (const budget of records) {
    const status = budget.status
    if (status !== 'draft' && status !== 'sent' && status !== 'accepted') continue
    if ((selected && status !== selected) || budget.convertedInvoiceId || documentDay(budget.convertedAt)) continue
    rows.push({
      label: [budget.number, budget.client.name].filter(Boolean).join(' · '),
      value: budgetStates[status] + ' · ' + amount(budget), to: link('budgets', budget.id),
    })
  }
  return response(state === 'borradores' ? 'Borradores de presupuesto' : 'Presupuestos ' + state,
    selected ? 'Sin convertir en factura.' : 'Borradores, enviados y aceptados sin convertir en factura.', rows)
}

function schedules(records: InvoiceSchedule[]) {
  const today = getDefaultInvoiceDates().issueDate
  const now = Date.now()
  const next = records.flatMap(schedule => {
    const day = documentDay(schedule.nextRunDate)
    if (!day || !schedule.nextRunDate || schedule.active !== true) return []
    const end = schedule.endDate
    if (end && !String(end).startsWith('0001-01-01') &&
        (!documentDay(end) || new Date(end).getTime() < Math.max(now, new Date(schedule.nextRunDate).getTime()))) return []
    return [{ schedule, day }]
  }).sort((a, b) => a.day.localeCompare(b.day))
  return response('Próximas programaciones', 'Una fecha por programación activa. Esta consulta no emite facturas.',
    next.map(({ schedule, day }) => ({
      label: [schedule.name, schedule.client.name].filter(Boolean).join(' · '),
      value: (day < today ? 'Pendiente desde el ' : '') + formatDate(day),
      to: link('invoice-schedules', schedule.id, true),
    })))
}

export async function runProfileTool(profileId: string, question: string, signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted()
  const tool = lookup(question)
  if (!tool) throw Error('No se ha identificado una consulta local.')
  if (!objectId.test(profileId)) throw Error('Selecciona un perfil válido.')
  // The regular list helpers can POST generate-due. A chat lookup must only read.
  async function get<T>(path: string) {
    const { data } = await apiClient.get<T>(path, { signal, headers: { 'X-Profile-Id': profileId } })
    signal.throwIfAborted()
    return data
  }
  switch (tool.name) {
    case 'Clientes':
      return findCustomers(profileId, tool.term, signal)
    case 'Factura por número': {
      const report = await get<Report>('/reports/invoices')
      if (!Array.isArray(report?.items)) throw Error('Falta el listado de facturas.')
      return invoices(verified(report.items, profileId), tool.number)
    }
    case 'Presupuestos':
      return budgets(verified(await get<Budget[] | null>('/budgets'), profileId), tool.state)
    case 'Programaciones':
      return schedules(verified(await get<InvoiceSchedule[] | null>('/invoice-schedules'), profileId))
  }
}
