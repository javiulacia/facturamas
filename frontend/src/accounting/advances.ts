import type { Entry, Source } from './model'

export function canAdvance(sale: Source) {
  return sale.kind === 'sale' && sale.total > 0 && !!sale.taxId.trim() &&
    sale.taxes?.length === 1 && sale.taxes[0].base > 0 && sale.taxes[0].withholding === 0
}

export const isAdvance = (entry: Entry) => entry.kind === 'sale' && entry.account === '438'

export function applicableAdvances(entries: Entry[], sale: Source) {
  if (sale.kind !== 'sale' || !sale.taxId.trim() || sale.total <= 0 ||
      !(sale.taxes?.reduce((base, t) => base + t.base, 0) > 0)) return []
  const taxId = sale.taxId.trim().toUpperCase()
  const paidLater = new Set(entries.filter(e => e.kind === 'settle' && !e.reversed && e.date > sale.date)
    .flatMap(e => e.allocations.map(a => a.entryId)))
  return entries.filter(e => {
    if (!isAdvance(e) || e.appliedBy || e.reversed || e.remaining !== 0 || e.total <= 0 ||
      e.date > sale.date || paidLater.has(e.id) || e.taxId.trim().toUpperCase() !== taxId || e.taxes.length !== 1) return false
    const original = e.taxes[0]
    return original.base > 0 && original.withholding === 0 && sale.taxes?.some(line =>
      line.base === -original.base && line.rate === original.rate && line.vat === -original.vat && line.withholding === 0)
  })
}

export function advanceLabel(entry: Entry) {
  if (isAdvance(entry)) return 'Anticipo'
  if (entry.kind === 'sale' && entry.advanceId) return 'Factura final'
  return ''
}
