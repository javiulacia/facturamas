import type { Receivable } from './receivables'

export type BankMovement = {
  id?: string
  profileId?: string
  date?: string
  description?: string
  reference?: string
  account?: string
  currency: string
  totalCents?: number
}

type Summary = { currency: string; income: number; outflow: number }
type Candidate = { invoice: Receivable; evidence: string }
type Review = {
  movement: BankMovement
  cents: number
  candidates: Candidate[]
  warnings: string[]
  conflict: boolean
}

const normalize = (value?: string) => typeof value === 'string'
  ? value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^\p{L}\d]+/gu, ' ').trim() : ''
const has = (text: string, key: string) => key.length >= 3 && text.includes(' ' + key + ' ')
const withinRange = (value: number) => Number.isSafeInteger(value) && Math.abs(value) < 2 ** 52

// Work in the same integer cents as the bank ledger. Compare positive and
// negative movements separately, so a payroll credit cannot skew card spending.
function median(values: number[]) {
  if (values.length < 5) return Infinity
  values.sort((a, b) => a - b)
  const mid = Math.floor(values.length / 2)
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
}

export function analyzeBank(profileId: string, rows: BankMovement[], invoices: Receivable[], posted = new Set<string>()) {
  const byAmount = new Map<string, Receivable[]>()
  for (const invoice of invoices) {
    if (invoice.profileId !== profileId || invoice.status !== 'issued') continue
    const cents = invoice.remainingCents
    if (!withinRange(cents) || cents <= 0) continue
    const key = invoice.currency.toUpperCase() + cents
    if (!byAmount.has(key)) byAmount.set(key, [])
    byAmount.get(key)!.push(invoice)
  }

  const totals = new Map<string, Summary>()
  const samples = new Map<string, number[]>()
  const fingerprints = new Map<string, Review>()
  const duplicate = new Set<Review>()
  const references = new Map<string, number>()
  const reviews: Review[] = []
  let excluded = 0
  for (const movement of rows) {
    if (movement.profileId !== profileId) continue
    const { totalCents: cents, date } = movement
    const currency = movement.currency.toUpperCase()
    if (cents == null || !withinRange(cents) || !/^[A-Z]{3}$/.test(currency) || !date) {
      excluded++
      continue
    }
    const total = totals.get(currency) ?? { currency, income: 0, outflow: 0 }
    if (cents > 0) total.income += cents
    else total.outflow -= cents
    totals.set(currency, total)
    if (cents) {
      const key = currency + Math.sign(cents)
      if (!samples.has(key)) samples.set(key, [])
      samples.get(key)!.push(Math.abs(cents))
    }

    const reference = normalize(movement.reference)
    const description = normalize(movement.description)
    const review: Review = { movement, cents, candidates: [], warnings: [], conflict: false }
    reviews.push(review)
    if (reference || description) {
      const key = JSON.stringify([normalize(movement.account), date, currency, cents, reference, description])
      const first = fingerprints.get(key)
      if (first) duplicate.add(first).add(review)
      else fingerprints.set(key, review)
    }
    if (cents <= 0 || (movement.id && posted.has(movement.id))) continue
    const text = ' ' + reference + ' | ' + description + ' '
    const numbered: Candidate[] = []
    const named: Candidate[] = []
    for (const invoice of byAmount.get(currency + cents) ?? []) {
      if (!invoice.issueDate || invoice.issueDate > date) continue
      if (has(text, normalize(invoice.number))) numbered.push({ invoice, evidence: 'Número de factura' })
      else if (has(text, normalize(invoice.client.taxId))) named.push({ invoice, evidence: 'NIF' })
      else if (has(text, normalize(invoice.client.name))) named.push({ invoice, evidence: 'Cliente' })
    }
    // An explicit number distinguishes recurring invoices for the same amount.
    review.candidates = numbered.length ? numbered : named
    for (const { invoice } of review.candidates) references.set(invoice.id, (references.get(invoice.id) ?? 0) + 1)
  }

  const medians = new Map(Array.from(samples, ([key, values]) => [key, median(values)]))
  for (const review of reviews) {
    const { movement, cents, candidates, warnings } = review
    if (duplicate.has(review)) warnings.push('Posible duplicado')
    if (!cents) warnings.push('Importe cero')
    const baseline = medians.get(movement.currency.toUpperCase() + Math.sign(cents))
    if (baseline && Math.abs(cents) > baseline * 3) warnings.push('Importe inusual')
    if (candidates.length > 1) warnings.push('Varias facturas posibles')
    const shared = candidates.some(({ invoice }) => references.get(invoice.id)! > 1)
    if (shared) warnings.push('Factura repetida en otros ingresos')
    review.conflict = duplicate.has(review) || shared || candidates.length > 1
  }
  const summaries = Array.from(totals.values())
  const overflow = summaries.some(row => !withinRange(row.income) || !withinRange(row.outflow))
  return { reviews, summaries, overflow, excluded }
}
