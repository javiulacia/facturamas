import { taxKey, uniqueCustomerKeys } from './domain/entitySearch'
import { z } from 'zod'
import type { Client } from '../types'
import { readPreference } from '../utils/preferences'
import { identityKey } from './domain/customers'
import { draftSchema, type AssistantDraft } from './domain/documents'

const prefix = 'facturamas:assistant:memory:v1:'
const id = z.string().regex(/^[a-f0-9]{24}$/)
const rule = z.object({
  clientId: id, taxId: z.string().trim().min(1).max(64), confirmed: z.number().int().positive(),
  alias: z.string().trim().max(80), concept: z.string().trim().max(250),
  currency: z.string().regex(/^[A-Z]{3}$/), price: z.number().nonnegative().max(1e9).nullable(),
  unit: z.enum(['hours', 'service']), days: z.number().int().min(0).max(3650).nullable(),
}).strict().refine(item => !!item.alias || !!item.concept || item.days != null)
  .refine(item => item.price == null || !!item.concept)
const schema = z.object({
  version: z.literal(1), profile: id, enabled: z.boolean(),
  closing: z.enum(['standard', 'formal', 'brief']), rules: z.array(rule).max(100),
}).strict()
export type Memory = z.infer<typeof schema>
export type Rule = z.infer<typeof rule>
export const change = 'facturamas:assistant:preferences'

export function memory(profile: string): Memory {
  const empty: Memory = { version: 1, profile, enabled: false, closing: 'standard', rules: [] }
  try {
    const result = schema.safeParse(JSON.parse(readPreference(prefix + profile)))
    return result.success && result.data.profile === profile ? result.data : empty
  } catch { return empty }
}

export function storeMemory(next: Memory) {
  const validated = schema.safeParse(next)
  if (!validated.success) throw Error('Revisa los valores. Se admiten hasta 100 preferencias por perfil.')
  const unique = new Set<string>()
  const clients = new Set<string>()
  for (const item of validated.data.rules) {
    if (item.alias && unique.has(aliasKey(item.alias))) throw Error('Este alias ya está reservado en el perfil.')
    if (clients.has(item.clientId)) throw Error('Edita la preferencia que ya existe para esa ficha.')
    if (item.alias && aliasKey(item.alias).length < 3) throw Error('Escribe un alias de al menos tres caracteres.')
    clients.add(item.clientId)
    unique.add(aliasKey(item.alias))
  }
  try { window.localStorage.setItem(prefix + next.profile, JSON.stringify(validated.data)) }
  catch { throw Error('El Mac no ha podido guardar la preferencia.') }
  window.dispatchEvent(new Event(change))
}

export function clearMemory(profile?: string) {
  try {
    if (profile !== undefined) window.localStorage.removeItem(prefix + profile)
    else Object.keys(window.localStorage).filter(key => key.startsWith(prefix)).forEach(key => window.localStorage.removeItem(key))
    window.dispatchEvent(new Event(change))
    return true
  } catch { return false }
}

export function aliasKey(value: string) {
  return identityKey(value).normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function owner(records: Client[], profile: string, item: Rule) {
  if (!uniqueCustomerKeys(records).has(taxKey(item.taxId))) return
  const matches = records.filter(c => c.profileId === profile && identityKey(c.taxId || '') === identityKey(item.taxId))
  if (matches.length === 1 && matches[0].id === item.clientId) return matches[0]
}

export function confirmedAliases(profile: string, records: Client[]) {
  const prefs = memory(profile)
  const aliases = new Map<string, string>()
  if (!prefs.enabled) return aliases
  const indexed = new Map(records.filter(c => c.profileId === profile).map(c => [c.id, c]))
  for (const rule of prefs.rules) {
    const client = indexed.get(rule.clientId)
    if (client && rule.alias && identityKey(client.taxId || '') === identityKey(rule.taxId)) {
      aliases.set(rule.clientId, rule.alias)
    }
  }
  return aliases
}

// Only propose empty fields. A budget validity period is not a payment term.
export function fill(draft: AssistantDraft, item: Rule, currency: string, invoice: boolean) {
  if (draft.lines || draft.schedule || draft.repeat || !draft.sourceTaxId ||
    identityKey(draft.sourceTaxId) !== identityKey(item.taxId)) return
  const next = { ...draft }
  if (item.concept && (!draft.concepto || identityKey(draft.concepto) === identityKey(item.concept))) {
    if (!draft.concepto) next.concepto = item.concept
    if (item.price != null && item.currency === currency && draft.precioHora == null &&
      (item.unit === 'hours' ? !draft.precioFijo : draft.horas == null)) {
      next.precioHora = item.price
      next.precioFijo = item.unit === 'service'
    }
  }
  if (invoice && draft.vencimientoDias == null && item.days != null) next.vencimientoDias = item.days
  if (draftSchema.safeParse(next).success && (next.concepto !== draft.concepto ||
    next.precioHora !== draft.precioHora || next.vencimientoDias !== draft.vencimientoDias)) return next
}

export function reminderClosing(profile: string) {
  const prefs = memory(profile)
  if (prefs.enabled && prefs.closing === 'formal') return 'Reciba un cordial saludo.'
  if (prefs.enabled && prefs.closing === 'brief') return 'Gracias.'
  return 'Un saludo.'
}
