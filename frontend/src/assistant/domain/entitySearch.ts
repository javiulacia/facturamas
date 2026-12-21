import type { Client } from '../../types'

export const categories = {
  clients: 'Clientes', contacts: 'Contactos', suppliers: 'Proveedores',
  invoices: 'Facturas emitidas', purchases: 'Facturas recibidas', budgets: 'Presupuestos',
  expenses: 'Gastos', bank: 'Banco', journal: 'Asientos', accounts: 'Cuentas', schedules: 'Programaciones',
}
export type Category = keyof typeof categories
export interface Entity {
  kind: Category
  name: string
  detail: string
  to?: string
  customerTaxId?: string
}

export const field = (value: unknown) => typeof value === 'string' ? value.trim() : ''
export function words(value: string) {
  return value.toLocaleLowerCase('es').normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu) ?? []
}
export const taxKey = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[\s.,\p{Pd}]/gu, '')
const emailKey = (value: string) => value.normalize('NFC').toLowerCase()

// Preserve an explicit legal form. "Mar SA" and "Mar SL" are different
// companies, while "Mar, S.L." and "Mar Sociedad Limitada" are equivalent.
function nameParts(tokens: string[]) {
  const match = tokens.join(' ').match(/(?:^| )(s ?l(?: ?u)?|s ?a(?: ?u)?|sociedad (?:de responsabilidad )?(?:limitada|anonima)(?: unipersonal)?)$/)
  if (!match) return { tokens, form: '' }
  const suffix = match[1]
  const form = suffix.startsWith('sociedad')
    ? (suffix.includes('limitada') ? 'sl' : 'sa') + (suffix.endsWith('unipersonal') ? 'u' : '')
    : suffix.replace(/ /g, '')
  return { tokens: tokens.slice(0, -suffix.split(' ').length), form }
}

export function searchTerm(text: string, allowSequence = false) {
  const raw = field(text)
  if (raw.length > 250) return null
  const parts = words(raw)
  const { tokens, form } = nameParts(parts)
  if (!tokens.length || (parts.join('').length < 3 && !(allowSequence && /^\d+$/.test(raw)))) return null
  const sequence = /^\d+$/.test(raw) ? raw.replace(/^0+(?=\d)/, '') : ''
  return { tokens, form, joined: tokens.join(''), sequence, tax: taxKey(raw), email: raw.includes('@') ? emailKey(raw) : '' }
}

type Query = NonNullable<ReturnType<typeof searchTerm>>
type Fields = {
  taxId?: string
  email?: string
  code?: string
  terms?: string[]
  // Aliases can suggest a record but cannot establish a customer's identity.
  aliases?: readonly string[]
}

// Index a projection once per open panel. Keep identifiers out of the
// free-text fields so partial emails and NIFs never resolve a customer.
export function indexEntity(entity: Entity, fields: Fields = {}) {
  const name = nameParts(words(entity.name))
  const code = words(field(fields.code)).join('')
  const sequence = field(fields.code).match(/(?:^|[-/])0*(\d+)$/)?.[1]
  return {
    entity, name, joined: name.tokens.join(''), code, sequence, tax: taxKey(field(fields.taxId)), email: emailKey(field(fields.email)),
    terms: fields.terms?.flatMap(term => words(field(term))) ?? [],
    aliases: fields.aliases?.map(alias => words(alias).join('')) ?? [],
  }
}
export type IndexedEntity = ReturnType<typeof indexEntity>

export function uniqueCustomerKeys(records: Client[]) {
  // Check all NIFs, including unnamed records and duplicates beyond page one.
  const counts = new Map<string, number>()
  for (const client of records) {
    const key = taxKey(field(client.taxId))
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...counts].filter(([key, n]) => n === 1 && /^[\p{L}\p{N}]+$/u.test(key)).map(([key]) => key))
}

export function customerEntities(records: Client[], aliases = new Map<string, string>()) {
  const unique = uniqueCustomerKeys(records)
  const entities: IndexedEntity[] = []
  for (const client of records) {
    const name = field(client.name)
    if (!name) continue
    const id = field(client.id)
    const taxId = field(client.taxId)
    const email = field(client.email)
    const key = taxKey(taxId)
    entities.push(indexEntity({
      kind: 'clients', name, detail: [taxId, email].filter(Boolean).join(' · '),
      to: /^[a-f0-9]{24}$/.test(id) ? '/clients/' + id + '/edit' : undefined,
      customerTaxId: unique.has(key) ? taxId : undefined,
    }, { taxId, email, aliases: unique.has(key) && aliases.has(id) ? [aliases.get(id)!] : [] }))
  }
  return entities
}

function span(tokens: string[], joined: string) {
  return tokens.some((token, index) => {
    if (!joined.startsWith(token)) return false
    let text = token
    for (let i = index + 1; i < tokens.length && text.length < joined.length; i++) text += tokens[i]
    return text === joined
  })
}

// At most one addition, omission, substitution or adjacent transposition.
// Do not guess short initials, numbers or the distinction between n and ñ.
function nearby(a: string, b: string) {
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1 ||
      !/^\p{L}+$/u.test(a) || !/^\p{L}+$/u.test(b) || a.includes('ñ') !== b.includes('ñ')) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1)
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i)
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

function relevance(item: IndexedEntity, query: Query) {
  if (query.email) return query.email === item.email ? 100 : 0
  if (item.tax === query.tax || item.code === query.joined) return 100
  if (query.sequence && item.sequence === query.sequence) return 85
  if (query.joined.length < 3 && !query.form) return 0
  const { tokens, form } = item.name
  if (query.form && query.form !== form) {
    // Omission of the unipersonal suffix may be a shorthand, but the
    // distinction matters for billing. Offer it as a manual choice only.
    return form.replace(/u$/, '') === query.form.replace(/u$/, '') && span(tokens, query.joined) ? 40 : 0
  }
  if (item.joined === query.joined) return query.form === form ? 95 : 90
  if (span(tokens, query.joined)) return 80
  if (item.aliases.includes(query.joined)) return 35

  const all = item.terms.length ? [...tokens, ...item.terms] : tokens
  let score = 75
  let typo = false
  for (const part of query.tokens) {
    if (span(tokens, part)) continue
    if (item.terms.includes(part)) score = Math.min(score, 65)
    else if (part.length >= 3 && !/\d/.test(part) && all.some(token => token.includes(part))) score = Math.min(score, 55)
    else if (!typo && all.some(token => nearby(token, part))) typo = true
    else return 0
  }
  return typo ? 30 : score
}

export function rankEntities(items: IndexedEntity[], query: Query, kind?: Category) {
  const matches: { entity: Entity; score: number; approximate: boolean }[] = []
  for (const item of items) {
    if (kind && item.entity.kind !== kind) continue
    const score = relevance(item, query)
    if (score) matches.push({ entity: item.entity, score, approximate: score < 50 })
  }
  return matches.sort((a, b) => b.score - a.score)
}
