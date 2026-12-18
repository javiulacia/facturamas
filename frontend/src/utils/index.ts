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

// Local calculations for UX preview (actual values come from backend)
export function calculateLineAmounts(quantity: number, unitPrice: number, vat: number, withholding: number) {
  const subtotal = round(quantity * unitPrice)
  const vatAmount = round(subtotal * vat / 100)
  const withholdingAmount = round(subtotal * withholding / 100)
  return { subtotal, vatAmount, withholdingAmount, lineTotal: round(subtotal + vatAmount - withholdingAmount) }
}

export function calculateLineTotal(quantity: number, unitPrice: number, vat: number, withholding: number) {
  return calculateLineAmounts(quantity, unitPrice, vat, withholding).lineTotal
}
