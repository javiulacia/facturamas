export const formatCurrency = (amount: number, currency = 'EUR'): string => {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency,
  }).format(amount)
}

export const formatDate = (date: Date | string): string => {
  // Calendar dates without a time are not UTC instants.
  const d = new Date(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date + 'T00:00:00' : date)
  return d.toLocaleDateString('es-ES', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

export function dateInput(value?: string | Date) {
  if (!value) return ''
  const iso = typeof value === 'string' ? value : value.toISOString()
  // Optional Go time.Time fields use the zero date when omitted.
  return iso.startsWith('0001-01-01') ? '' : iso.slice(0, 10)
}

export const getDefaultInvoiceDates = (now = new Date()) => {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  const today = `${now.getFullYear()}-${month}-${day}`
  return { issueDate: today, dueDate: today }
}

export const round = (val: number): number => {
  return Math.sign(val) * Math.round(Math.abs(val) * 100) / 100
}

// Mirror Go's decimal arithmetic, including scientific notation, discounts
// and ties rounded away from zero. Never multiply a binary float by a rate.
function decimal(value: number) {
  const [digits, exponent = '0'] = (Number.isFinite(value) ? value : 0).toString().split('e')
  const [whole, fraction = ''] = digits.split('.')
  const places = fraction.length - Number(exponent)
  return {
    n: BigInt(whole + fraction) * 10n ** BigInt(Math.max(-places, 0)),
    d: 10n ** BigInt(Math.max(places, 0)),
  }
}

function roundedInteger(n: bigint, d: bigint) {
  return (n + (n < 0n ? -d : d) / 2n) / d
}

export function calculateLineAmounts(quantity: number, unitPrice: number, vat: number, withholding: number) {
  const q = decimal(quantity)
  const p = decimal(unitPrice)
  const base = roundedInteger(q.n * p.n * 100n, q.d * p.d)
  const tax = ({ n, d }: ReturnType<typeof decimal>) => roundedInteger(base * n, 100n * d)
  const added = tax(decimal(vat))
  const withheld = tax(decimal(withholding))
  return {
    subtotal: Number(base) / 100, vatAmount: Number(added) / 100,
    withholdingAmount: Number(withheld) / 100, lineTotal: Number(base + added - withheld) / 100,
  }
}

export function calculateLineTotal(quantity: number, unitPrice: number, vat: number, withholding: number) {
  return calculateLineAmounts(quantity, unitPrice, vat, withholding).lineTotal
}
