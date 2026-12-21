import type { Reply, Work, Search } from './domain/conversation'
import type { Proposal } from './domain/documents'
import { findCustomers } from './profileTools'

type Selection = Proposal | Extract<Reply, { type: 'client-change' }>
type CustomerRequest = { term: string; assign: boolean }

function words(value: string) {
  return value.toLocaleLowerCase('es').normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu) ?? []
}

function mentions(message: string, term: string) {
  const quoted = words(term)
  return quoted.length > 0 && (' ' + words(message).join(' ') + ' ').includes(' ' + quoted.join(' ') + ' ')
}

export function selectCustomer(proposal: Proposal, cliente: string, sourceTaxId: string): Selection {
  const { draft } = proposal
  // Expanding a short name to its legal form must not silently transfer
  // prices from a different customer, including a namesake.
  const compatible = draft.sourceTaxId ? draft.sourceTaxId === sourceTaxId : !draft.cliente ||
    mentions(cliente, draft.cliente) || mentions(sourceTaxId, draft.cliente)
  if (!compatible) return { type: 'client-change', cliente, sourceTaxId }
  return { ...proposal, draft: { ...draft, cliente, sourceTaxId } }
}

export async function customerTool(id: string, question: string, request: CustomerRequest, thread: Work,
  signal: AbortSignal): Promise<Reply> {
  const { proposal } = thread
  const prior = thread.active === 'customers' ? thread.search : undefined
  // The model cannot invent an identifier, choose the profile or query all
  // customers. References without a literal can reuse only this tab's term.
  if (request.term && !mentions(question, request.term)) {
    return { type: 'message', text: 'No he podido verificar el nombre. ¿Con qué parte del nombre o NIF busco la ficha?' }
  }
  const term = request.term || prior?.term || proposal?.draft.cliente
  if (!term) return { type: 'message', text: '¿Qué nombre o NIF quieres buscar?' }
  const result = await findCustomers(id, term, signal)
  const assign = !!proposal && (request.assign || prior?.assign === true)
  const outcome = result.rows.length === 0 ? 'none' : result.rows.length === 1 ? 'one' : 'many'
  const search: Search = { term, outcome, assign }
  const row = result.rows[0]
  const taxId = result.customerTaxId
  if (proposal && outcome === 'one' && taxId) {
    if (assign) {
      const applied = selectCustomer(proposal, row.label, taxId)
      if (applied.type === 'client-change') return applied
      result.detail = 'He completado el nombre del cliente en la propuesta. Puedes deshacer el cambio.'
      return { type: 'lookup', question, result, applied, search: { ...search, assign: false } }
    }
    // A read alone does not change a draft. Offer an explicit choice.
    row.customerTaxId = taxId
  }
  if (proposal && outcome === 'none') result.detail += ' El borrador sigue disponible. Prueba con otro nombre o el NIF.'
  return { type: 'lookup', question, result, search }
}
