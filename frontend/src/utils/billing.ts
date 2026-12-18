import type { Budget, Client, ClientData, Invoice, InvoiceLine, Profile } from '../types'
import { calculateLineAmounts, round } from './index'

type BillingProfile = Pick<Profile, 'type' | 'defaultVat' | 'defaultWithholding'>

export function newLine(profile: BillingProfile | null): InvoiceLine {
  return {
    description: '', quantity: 1, unitPrice: 0,
    vat: profile?.defaultVat ?? 21,
    withholding: profile?.type === 'company' ? 0 : (profile?.defaultWithholding ?? 15),
    subtotal: 0, vatAmount: 0, withholdingAmount: 0, lineTotal: 0,
  }
}

// Match calculateTotalsFromLines in Go. Taxes are rounded per line, not on the
// sum of the unrounded amounts. Empty numeric fields only preview as zero.
export function previewDocument(lines: InvoiceLine[], service: boolean, company: boolean) {
  let subtotal = 0
  let vatAmount = 0
  let withholdingAmount = 0
  const calculated = lines.map(line => {
    const quantity = service ? 1 : line.quantity || 0
    const unitPrice = line.unitPrice || 0
    const vat = line.vat || 0
    const withholding = company ? 0 : line.withholding || 0
    const amounts = calculateLineAmounts(quantity, unitPrice, vat, withholding)
    subtotal += amounts.subtotal
    vatAmount += amounts.vatAmount
    withholdingAmount += amounts.withholdingAmount
    return { ...line, quantity, unitPrice, vat, withholding, ...amounts }
  })
  const totals = { subtotal: round(subtotal), vatAmount: round(vatAmount), withholdingAmount: round(withholdingAmount) }
  return { lines: calculated, totals, grandTotal: round(totals.subtotal + totals.vatAmount - totals.withholdingAmount) }
}

export function totalsByCurrency(documents: (Invoice | Budget)[]) {
  const sums = new Map<string, { currency: string; total: number; vat: number; withholding: number }>()
  for (const document of documents) {
    const currency = document.currency || 'EUR'
    const amounts = sums.get(currency) ?? { currency, total: 0, vat: 0, withholding: 0 }
    amounts.total += document.grandTotal ?? 0
    amounts.vat += document.vatAmount ?? 0
    amounts.withholding += document.withholdingAmount ?? 0
    sums.set(currency, amounts)
  }
  return Array.from(sums.values(), amounts => ({
    currency: amounts.currency, total: round(amounts.total), vat: round(amounts.vat), withholding: round(amounts.withholding),
  }))
}

export function clientSnapshot(client?: Client): ClientData {
  return {
    id: client?.id ?? '', name: client?.name ?? '', taxId: client?.taxId ?? '',
    address: client?.address ?? '', city: client?.city ?? '', postalCode: client?.postalCode ?? '',
    country: client?.country ?? '', email: client?.email ?? '',
  }
}

// Older documents may lack a client ID. Names alone cannot establish identity.
export function matchClientId(clients: Client[], taxId: string) {
  const key = taxId.trim().toUpperCase()
  if (!key) return undefined
  const matches = clients.filter(client => client.taxId.trim().toUpperCase() === key)
  return matches.length === 1 ? matches[0].id : undefined
}
