import type { Asset, Entry } from './model'

export function monthEnd(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return ''
  const [year, part] = month.split('-').map(Number)
  return new Date(Date.UTC(year, part, 0)).toISOString().slice(0, 10)
}

// Keep the preview in cents. Like the backend, calculate one rounded target
// for all completed months, then subtract amounts posted earlier.
export function depreciation(asset: Asset, month: string) {
  if (asset.disposed || !monthEnd(month)) return 0
  const [year, part] = month.split('-').map(Number)
  const [startYear, startMonth] = asset.start.split('-').map(Number)
  const elapsed = Math.min(asset.months, Math.max(0, 12 * (year - startYear) + part - startMonth + 1))
  const n = BigInt(asset.months)
  const target = (BigInt(asset.cost - asset.residual) * BigInt(elapsed) + n / 2n) / n
  return Math.max(0, Number(target) - asset.depreciated)
}

export function inventoryBalance(entries: Entry[], account: string, through: string) {
  let balance = 0
  for (const entry of entries) {
    if (entry.date > through) continue
    for (const line of entry.lines) if (line.account === account) balance += line.debit - line.credit
  }
  return balance
}
