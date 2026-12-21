import { z } from 'zod'
import { identityKey as normalize } from './customers'
import { draftSchema, type AssistantDraft } from './documents'

const id = z.string().regex(/^[a-f0-9]{24}$/).refine(value => !/^0+$/.test(value))
export const historyInvoice = z.strictObject({
  id, profileId: id, number: z.string().trim().min(1), issueDate: z.iso.date(),
  billingUnit: z.enum(['hours', 'days', 'service']),
  status: z.enum(['issued', 'paid']), currency: z.string().regex(/^[A-Z]{3}$/),
  client: z.strictObject({ id: z.string().optional(), name: z.string(), taxId: z.string() }),
  lines: z.array(z.strictObject({
    description: z.string().trim().min(1),
    quantity: z.number().min(-1e10).max(1e10).refine(n => n !== 0),
    unitPrice: z.number().nonnegative().max(1e10),
  })).min(1),
})
export type HistoryInvoice = z.infer<typeof historyInvoice>

interface Suggestion {
  source: { number?: string; date: string }
  count: number
  fields: Pick<Partial<AssistantDraft>, 'cliente' | 'concepto' | 'precioHora' | 'precioFijo'>
}

export type HistoryResult = { message: string } | { client: string; taxId: string; suggestions: Suggestion[] }

function source(row: HistoryInvoice) {
  return { number: row.number, date: row.issueDate }
}

// A selected customer is bound by tax ID even when its legal name changed.
// Historical snapshots never replace the current customer record.
export function suggest(invoices: HistoryInvoice[], draft: AssistantDraft, query: string, currency: string, profileId: string): HistoryResult {
  if (!profileId || !Array.isArray(invoices) || invoices.some(row => row?.profileId !== profileId)) {
    return { message: 'No se pudo verificar el perfil del historial.' }
  }
  const name = normalize(query)
  const selected = draft.sourceTaxId !== undefined
  const taxId = normalize(draft.sourceTaxId ?? '')
  if (selected && !taxId) return { message: 'No se ha podido verificar el NIF del cliente.' }
  const issued = invoices.filter(row => row.status === 'issued' || row.status === 'paid')
  let matches = issued.filter(({ client }) => selected ? normalize(client.taxId) === taxId
    : normalize(client.name) === name || normalize(client.taxId) === name)
  // Only a manually entered search can be partial. A name from the proposal
  // must already match exactly, just like the client picker in the editor.
  if (!selected && !matches.length && !draft.cliente.trim() && name.length >= 3) {
    matches = issued.filter(({ client }) => normalize(client.name).includes(name))
  }
  const identities = new Set(matches.map(({ client }) => {
    const nif = normalize(client.taxId)
    return nif ? 'tax:' + nif : client.id && 'id:' + client.id
  }))
  if (identities.size > 1 || identities.has(undefined) || identities.has('')) {
    return { message: 'No se puede identificar a un único cliente. Comprueba el NIF en el formulario.' }
  }
  const rows = matches.filter(row => row.currency === currency)
    .sort((a, b) => b.issueDate.localeCompare(a.issueDate))
  if (!rows.length) return { message: 'No hay facturas para ese cliente en ' + currency + '.' }

  const client = rows[0].client
  const missingClient = !draft.cliente.trim()
  const cliente = draft.cliente.trim() || (normalize(client.taxId) === name ? client.taxId : client.name)
  const concept = normalize(draft.concepto)
  const prompt = normalize(draft.prompt)
  // A number the parser did not resolve could be the requested price.
  const unclassified = prompt.replace(normalize(cliente), '').replace(/\d+(?:[.,]\d+)? *(?:horas?|hrs?|h|días?|dias?)\b/g, '')
  const addPrice = draft.precioHora == null && !/\d/.test(unclassified)
  const hourly = draft.horas != null || (draft.precioHora != null && !draft.precioFijo) || /\b(?:horas?|hrs?|h)\b/.test(prompt)
  const fixed = draft.precioFijo || /\bprecio (?:fijo|cerrado)\b/.test(prompt)
  // Count distinct documents, never the number of repeated lines. Newest
  // first keeps a real example and breaks ties between equally common prices.
  const evidence = new Map<string, Suggestion>()
  const seen = new Set<string>()
  for (const row of rows) {
    const service = row.billingUnit === 'service'
    if (service ? hourly : row.billingUnit !== 'hours' || fixed) continue
    for (const line of row.lines) {
      const description = normalize(line.description)
      if (!description || (concept && concept !== description)) continue
      if (!Number.isFinite(line.quantity) || line.quantity <= 0 || (service && line.quantity !== 1)) continue
      const fields: Suggestion['fields'] = {}
      if (missingClient) fields.cliente = cliente
      if (!concept) fields.concepto = line.description.trim()
      if (addPrice && Number.isFinite(line.unitPrice) && line.unitPrice > 0) {
        fields.precioHora = line.unitPrice
        if (service) fields.precioFijo = true
      }
      if (!fields.concepto && fields.precioHora == null) continue
      if (!draftSchema.safeParse({ ...draft, ...fields }).success) continue
      const key = JSON.stringify([description, fields.precioHora, fields.precioFijo])
      const occurrence = JSON.stringify([row.id, key])
      if (seen.has(occurrence)) continue
      seen.add(occurrence)
      const match = evidence.get(key)
      if (match) match.count++
      else evidence.set(key, { fields, source: source(row), count: 1 })
    }
  }
  const suggestions = [...evidence.values()].sort((a, b) => b.count - a.count).slice(0, 3)
  if (!suggestions.length && missingClient && cliente && draftSchema.safeParse({ ...draft, cliente }).success) {
    suggestions.push({ fields: { cliente }, source: source(rows[0]), count: 1 })
  }
  return suggestions.length ? { client: selected ? draft.cliente : client.name, taxId: draft.sourceTaxId ?? client.taxId.trim(), suggestions }
    : { message: 'No hay líneas compatibles. Revisa el concepto, la unidad y el precio en el formulario.' }
}
