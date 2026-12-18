import type { Invoice } from '../types'

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const searchText = (value: string) => normalize(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')

// Invoice snapshots from older backups have no client ID. Use the tax ID
// first so that two customers with the same display name stay separate.
function clientKey({ client }: Invoice) {
  const taxId = client.taxId?.replace(/[\s.-]/g, '').toUpperCase()
  if (taxId) return 'tax:' + taxId
  return client.id ? 'id:' + client.id : 'name:' + normalize(client.name)
}

type Customer = { key: string; name: string; taxId: string; count: number }

export function searchInvoices(invoices: Invoice[], term: string, selectedKey: string) {
  const query = searchText(term)
  const customers = new Map<string, Customer>()
  let matchedName = false
  const matches = query ? invoices.filter(invoice => {
    const byName = searchText(invoice.client.name).includes(query)
    if (!byName && !searchText(invoice.number || '').includes(query)) return false
    if (byName) matchedName = true
    const key = clientKey(invoice)
    const group = customers.get(key)
    if (group) group.count++
    else customers.set(key, { key, name: invoice.client.name.trim(), taxId: invoice.client.taxId || '', count: 1 })
    return true
  }) : invoices

  const choices = matchedName ? [...customers.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')) : []
  const customer = choices.length === 1 ? choices[0] : choices.find(c => c.key === selectedKey)
  const rows = customer && choices.length > 1 ? matches.filter(i => clientKey(i) === customer.key) : matches
  return { rows, choices, customer }
}
