import { ascending, isDocument, isPurchase, sum, type Entry, type Snapshot } from './model'
import type { Dates } from './reportData'

export type CashSide = 'both' | 'sale' | 'purchase'

export interface CashDetail {
  date: string
  doc: Entry
  movement?: Entry
  reason: string
  paid: number
  vat: number
  outstanding: number
  pendingVAT: number
  deadline: string
}

export interface CashReport {
  rows: CashDetail[]
  pending: CashDetail[]
  alerts: { text: string; to: string }[]
  output: number
  input: number
}

type Change = { date: string; entry?: Entry; amount: number; cancel?: boolean }

// Currency values are integer cents. Round the cumulative amount, then take
// the difference for each movement, even when it predates the selected range.
function portion(vat: number, paid: number, total: number) {
  const d = BigInt(total)
  return Number((BigInt(vat) * BigInt(paid) + d / 2n) / d)
}

function specialPurchase(entry: Entry) {
  return isPurchase(entry) && !!entry.special
}

export function cashDocuments(entries: Entry[], end: string, side: CashSide) {
  return entries.filter(e => isDocument(e) && !specialPurchase(e) && e.date <= end &&
    (side === 'both' || (e.kind === 'sale') === (side === 'sale')))
}

export function simulateCashVAT(data: Pick<Snapshot, 'entries' | 'pending'>, dates: Dates,
  side: CashSide = 'both', excluded = new Set<string>()): CashReport {
  const result: CashReport = { rows: [], pending: [], alerts: [], output: 0, input: 0 }
  const seen = new Map(data.entries.map(e => [e.id, e]))
  const changes = new Map<string, Change[]>()
  function append(id: string, change: Change) {
    const list = changes.get(id)
    if (list) list.push(change)
    else changes.set(id, [change])
  }

  // Current "remaining", "paid" and "reversed" are not historical values.
  // Rebuild the settlement timeline from actual allocations and their reversals.
  for (const entry of [...data.entries].sort(ascending)) {
    if (entry.date > dates.to) break
    if (side !== 'sale' && specialPurchase(entry)) {
      result.alerts.push({ text: (entry.number || entry.memo) + ' · Compra especial excluida de la simulación.',
        to: '/journal/' + entry.id })
    }
    const reversing = entry.kind === 'reverse'
    const original = reversing ? seen.get(entry.reverses) : entry
    if (!original) continue
    if (reversing && isDocument(original)) append(original.id, { date: entry.date, entry, amount: 0, cancel: true })
    if (original.kind !== 'settle') continue
    for (const a of original.allocations) {
      append(a.entryId, { date: entry.date, entry, amount: reversing ? -a.amount : a.amount })
    }
  }

  for (const doc of cashDocuments(data.entries, dates.to, side)) {
    if (excluded.has(doc.id)) continue
    const sale = doc.kind === 'sale'
    const vat = sum(doc.taxes, t => sale ? t.vat : t.deductible)
    const deadline = String(Number(doc.date.slice(0, 4)) + 1) + '-12-31'
    const alert = (text: string) => result.alerts.push({ text: (doc.number || doc.memo) + ' · ' + text, to: '/journal/' + doc.id })
    if (!Number.isSafeInteger(doc.total) || doc.total <= 0 || !Number.isSafeInteger(vat) || vat < 0 || !doc.taxes.length) {
      alert('Revisa el importe y el desglose de IVA. Documento excluido del cálculo.')
      continue
    }
    const timeline = changes.get(doc.id) ?? []
    if (deadline <= dates.to) {
      // Include payments on 31 December first, then recognise any remainder.
      timeline.push({ date: deadline, amount: 0 })
      timeline.sort((a, b) => a.date.localeCompare(b.date))
    }
    const rows: CashDetail[] = []
    let paid = 0
    let recognized = 0
    let cancelled = false
    let mature = false
    let invalid = false
    for (const action of timeline) {
      if (cancelled) break
      if (!action.entry) {
        mature = true
        if (paid === doc.total) continue
      }
      paid += action.amount
      if (!Number.isSafeInteger(paid) || paid < 0 || paid > doc.total || action.date < doc.date) {
        invalid = true
        break
      }
      cancelled = !!action.cancel
      const next = cancelled ? 0 : mature ? vat : portion(vat, paid, doc.total)
      const reason = !action.entry ? 'Fecha límite' : action.entry.kind === 'reverse' ? 'Reversión'
        : (sale ? 'Cobro' : 'Pago') + (mature ? ' posterior al límite' : '')
      if (action.date >= dates.from) rows.push({
        date: action.date, doc, movement: action.entry, reason, paid: action.amount,
        vat: next - recognized, outstanding: cancelled ? 0 : doc.total - paid,
        pendingVAT: cancelled ? 0 : vat - next, deadline,
      })
      recognized = next
    }
    if (invalid) {
      alert('Los pagos no cuadran con el documento. Se excluye hasta revisar el reparto.')
      continue
    }
    for (const row of rows) {
      result.rows.push(row)
      if (sale) result.output += row.vat
      else result.input += row.vat
    }
    if (cancelled) continue
    if (doc.historicPaid && paid < doc.total) alert('Cobro histórico sin justificar. Comprueba los importes y fechas.')
    if (doc.taxes.some(t => t.withholding)) alert('Con retención. Verifica la proporción calculada sobre el neto.')
    if (paid < doc.total) {
      if (mature) alert('Queda saldo tras la fecha límite. La cuota ya se ha incluido.')
      result.pending.push({ date: dates.to, deadline, doc, reason: 'Saldo al cierre',
        paid: 0, vat: 0, outstanding: doc.total - paid, pendingVAT: vat - recognized })
    }
  }
  for (const item of data.pending) {
    if (item.date > dates.to || (item.kind !== 'bank' && side !== 'both' && (item.kind === 'sale') !== (side === 'sale'))) continue
    const label = item.number || item.party || item.memo || item.id
    result.alerts.push({ text: label + (item.kind === 'bank' ? ' · Pendiente de conciliación.' : ' · Pendiente de contabilizar.'),
      to: '/accounting/' + item.id })
  }
  result.rows.sort((a, b) => a.date.localeCompare(b.date))
  result.pending.sort((a, b) => a.deadline.localeCompare(b.deadline))
  return result
}
