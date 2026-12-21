import { currencyOf, documentDay } from '../pages/dashboardForecast'
import { apiClient } from '../services/api'
import type { Client, Invoice, Profile } from '../types'
import { getDefaultInvoiceDates } from '../utils'
import { clientSnapshot, previewDocument } from '../utils/billing'
import { ClientDataSchema, InvoiceLineSchema } from '../utils/validation'

const objectId = /^[a-f0-9]{24}$/
const repeat = /^(?:repite|repetir|duplica|duplicar|copia|copiar|recrea|vuelve a hacer|volver a hacer)(?:me|le)? /
const create = /^(?:haz|hacer|crea|crear|prepara|preparar|genera|generar)(?:me|le)? /
const hint = 'Indica la factura de origen sin cambios, por ejemplo «Repite la factura A-00028». Podrás editar el borrador después.'

function normalize(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ').trim()
}

function instruction(question: string) {
  return normalize(question).replace(/^[¿¡\s]+|[?!.]+$/g, '').replace(/^por favor,? |,? por favor$/g, '')
    .replace(/^(?:me )?(?:puedes|podrias|quiero|quisiera|necesito) /, '')
}

// Route even an unsupported modification here, so a failed repeat request
// cannot silently fall back to inventing a draft from scratch.
export function isRepeat(question: string): boolean {
  const text = instruction(question)
  return /\bfactura\b/.test(text) && (repeat.test(text)
    || (create.test(text) && /\b(?:misma|igual|como|identica)\b/.test(text)))
}

function parse(question: string) {
  if (!isRepeat(question)) throw Error(hint)
  let text = instruction(question).replace(repeat, '').replace(create, '')
  const recipient = text.match(/^a (.+?) ((?:(?:la|una|otra) )?(?:misma |ultima )?factura\b.*)$/)
  if (recipient) text = recipient[2]

  const previous = / (?:que el|del|como la del|igual a la del) mes (?:pasado|anterior)(?= (?:de|para|a) |$)/
  const lastMonth = previous.test(text)
  text = text.replace(previous, '')
    .replace(/^(?:una |otra |la )?factura (?:igual (?:a|que)|como) la ultima(?: factura)?\b/, 'ultima factura')
    .replace(/^(?:una |otra )?factura (?:igual (?:a|que)|como) la /, 'factura ')
    .replace(/^(?:una |otra )?factura (para|a) (.+?) como la ultima$/, 'ultima factura $1 $2')
  const document = text.match(/^(?:(?:la|una|otra) )?(?:(ultima|anterior|misma) )?factura(?: (.+))?$/)
  if (!document) throw Error(hint)

  const latest = document[1] === 'ultima' || document[1] === 'anterior'
  const tail = document[2] || ''
  const reference = tail.replace(/^(?:(?:numero|num\.?|n\.?o) |(?:n\.?[º°]|#) *)/, '')
  const source = reference.match(/^(?:([a-z0-9][a-z0-9._/-]*\d|\d)(?: |$))?(?:(?:de|para|a|del cliente) (.+))?$/)
  if (!source || (recipient && source[2]) || (tail !== reference && !source[1])) throw Error(hint)
  const number = source[1]
  const customer = (recipient?.[1] || source[2])?.replace(/^(?:el |al )?cliente /, '')
  if (!latest && !lastMonth && !number && !customer) throw Error(hint)
  if (customer && (/\b(?:pero|cambia|cambiando|con|sin|añade|quita|sube|baja|por|importe|iva|irpf|horas?|mes|trimestre|año|pagada|pendiente)\b|[€$%]/.test(customer)
    || !/[\p{L}\d]/u.test(customer))) throw Error(hint)
  return { latest, lastMonth, number, customer }
}

const taxKey = (value: string) => value.trim().toUpperCase().replace(/[\s.-]/g, '')

function resolveCustomer(clients: Client[], term: string) {
  const name = term.replace(/[.,]/g, '')
  const taxId = taxKey(term.replace(/^(?:nif|cif)[: ]+/, ''))
  const matching = clients.filter(client => {
    const full = normalize(client.name).replace(/[.,]/g, '')
    return full === name || full.replace(/ (?:slu?|sau?)$/, '') === name || taxKey(client.taxId) === taxId
  })
  if (matching.length > 1) throw Error('Hay varios clientes con ese nombre. Indica el NIF o el número completo de la factura.')
  return matching[0]
}

function sameNumber(actual: string, requested: string) {
  if (!/^\d+$/.test(requested)) return normalize(actual) === requested
  const sequence = actual.match(/(?:^|[-/])0*(\d+)$/)?.[1]
  return sequence === requested.replace(/^0+(?=\d)/, '')
}

function sameAmount(saved: number | undefined, calculated: number) {
  return saved === calculated && Number.isFinite(calculated) && Math.abs(calculated * 100) < 2 ** 52
}

// Recalculate with the same rules as the new-document form. Old tax or
// rounding rules must not silently change a repeated invoice by a cent.
function reusable(invoice: Invoice, clients: Client[], profile: Profile): Invoice {
  const { emitter, billingUnit, lines } = invoice
  if (!invoice.id || !objectId.test(invoice.id) || !invoice.number?.trim()
      || (invoice.status !== 'issued' && invoice.status !== 'paid')
      || !emitter || emitter.profileType !== profile.type || (emitter.profileId && emitter.profileId !== profile.id)
      || !emitter.taxId || taxKey(emitter.taxId) !== taxKey(profile.taxId)) {
    throw Error('No se pudo verificar la factura de origen y su emisor en este perfil.')
  }
  const currency = currencyOf(invoice.currency, '')
  if (!currency || currency !== currencyOf(profile.defaultCurrency, '')) {
    throw Error('La moneda original no coincide con la del perfil. No se convertirán importes.')
  }

  const original = invoice.client
  const matches = clients.filter(c => taxKey(c.taxId) === taxKey(original.taxId))
  const current = matches[0]
  if (!original.name?.trim() || !taxKey(original.taxId) || matches.length !== 1 || !current.id || !objectId.test(current.id)
      || (original.id && original.id !== current.id) || !ClientDataSchema.safeParse(current).success) {
    throw Error('Comprueba que el cliente tenga una ficha vigente, completa y única con el mismo NIF.')
  }

  const service = billingUnit === 'service'
  const company = profile.type === 'company'
  if ((!service && billingUnit !== 'hours' && billingUnit !== 'days') || !Array.isArray(lines) || !lines.length
      || lines.some(line => !InvoiceLineSchema.safeParse(line).success
        || (service && line.quantity !== 1) || (company && line.withholding !== 0))) {
    throw Error('La unidad, las líneas o las retenciones no son compatibles con este perfil.')
  }
  // The invoice form uses single-line descriptions and step="0.01".
  if (lines.some(line => /[\r\n]/.test(line.description) || Number(line.quantity.toFixed(2)) !== line.quantity
      || Number(line.unitPrice.toFixed(2)) !== line.unitPrice)) {
    throw Error('El formulario requiere descripciones en una línea, cantidades y precios con un máximo de dos decimales.')
  }
  const preview = previewDocument(lines, service, company)
  const parts = ['subtotal', 'vatAmount', 'withholdingAmount'] as const
  if (!sameAmount(invoice.grandTotal, preview.grandTotal)
      || parts.some(key => !sameAmount(invoice[key], preview.totals[key]))
      || lines.some((line, i) => !sameAmount(line.lineTotal, preview.lines[i].lineTotal)
        || parts.some(key => !sameAmount(line[key], preview.lines[i][key])))) {
    throw Error('Los importes o impuestos originales no coinciden con el cálculo actual. Revisa la factura antes de repetirla.')
  }
  return {
    id: invoice.id, profileId: invoice.profileId, number: invoice.number, issueDate: invoice.issueDate,
    status: invoice.status, client: clientSnapshot(current), currency, billingUnit,
    lines: preview.lines, ...preview.totals, grandTotal: preview.grandTotal,
  }
}

export async function invoiceSources(profile: Profile, question: string, signal: AbortSignal, previousTaxId?: string): Promise<Invoice[]> {
  signal.throwIfAborted()
  const query = parse(question)
  const contextual = /^(?:este|ese|dicho|mismo) cliente$/.test(query.customer || '') ||
    (!query.customer && !query.number && /^(?:hazle|preparale|repitele) /.test(instruction(question)))
  if (contextual && !previousTaxId?.trim()) {
    throw Error('Indica el nombre o NIF del cliente. La consulta anterior debe identificar a un único cliente.')
  }
  const profileId = profile.id
  if (!profileId || !objectId.test(profileId) || !profile.taxId || !taxKey(profile.taxId)
      || (profile.type !== 'company' && profile.type !== 'self_employed')) {
    throw Error('Selecciona un perfil con los datos fiscales completos.')
  }
  // No listInvoices(), duplicateInvoice() or generate-due: selecting a
  // source must not emit anything, even when a schedule is overdue.
  const config = { signal, headers: { 'X-Profile-Id': profileId } }
  const [{ data: invoices }, { data: clients }] = await Promise.all([
    apiClient.get<Invoice[]>('/invoices', config),
    apiClient.get<Client[]>('/clients', config),
  ])
  signal.throwIfAborted()
  if (!Array.isArray(invoices) || !Array.isArray(clients)
      || invoices.some(item => item?.profileId !== profileId || typeof item.client?.taxId !== 'string')
      || clients.some(item => item?.profileId !== profileId || typeof item.taxId !== 'string' || typeof item.name !== 'string')) {
    throw Error('No se pudo verificar el perfil de las facturas y clientes.')
  }
  const customer = contextual
    ? clients.find(item => taxKey(item.taxId) === taxKey(previousTaxId!))
    : query.customer ? resolveCustomer(clients, query.customer) : undefined
  if ((contextual || query.customer) && !customer) return []
  const now = new Date()
  const month = getDefaultInvoiceDates(new Date(now.getFullYear(), now.getMonth() - 1, 1)).issueDate.slice(0, 7)
  const candidates = invoices.flatMap(invoice => {
    if (customer && taxKey(invoice.client.taxId) !== taxKey(customer.taxId)) return []
    if (query.number && !sameNumber(invoice.number || '', query.number)) return []
    const day = documentDay(invoice.issueDate)
    if (!day) throw Error('Una factura no tiene una fecha de emisión válida. Indica su número o revisa los datos.')
    if (query.lastMonth && !day.startsWith(month + '-')) return []
    return [{ day, invoice }]
  }).sort((a, b) => b.day.localeCompare(a.day))

  // Issue dates can tie. Never choose by array order or silently drop a
  // candidate that the user might have meant.
  const results = query.latest ? candidates.filter(item => item.day === candidates[0].day) : candidates
  if (results.length > 10) throw Error('Hay más de 10 coincidencias. Indica el número completo de la factura.')
  return results.map(item => reusable(item.invoice, clients, profile))
}
