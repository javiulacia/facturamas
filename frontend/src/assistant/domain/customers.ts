import { taxKey, uniqueCustomerKeys } from './entitySearch'
import type { Client } from '../../types'
import type { AssistantDraft } from './documents'

export function identityKey(value: string) {
  return value.trim().normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('es')
}

export function matchingDraftClients(clients: Client[], profileId: string, draft: Pick<AssistantDraft, 'cliente' | 'sourceTaxId'>) {
  const key = identityKey(draft.sourceTaxId ?? draft.cliente)
  if (!profileId || !key) return []
  const scoped = clients.filter(client => client.profileId === profileId)
  const unique = uniqueCustomerKeys(scoped)
  return scoped.filter(client => unique.has(taxKey(client.taxId ?? '')) &&
    (identityKey(client.taxId) === key || (draft.sourceTaxId === undefined && identityKey(client.name) === key)))
}
