import { z } from 'zod'
import { historyInvoice, type HistoryInvoice } from './domain/history'
import { readList } from './profileReader'

export type { HistoryInvoice } from './domain/history'
const history = z.array(historyInvoice)

// Never fall back to the full invoices endpoint or trigger due schedules.
// Validate every profile before filtering and reject unprojected records.
export async function readHistory(profileId: string, signal: AbortSignal): Promise<HistoryInvoice[]> {
  signal.throwIfAborted()
  if (/^0{24}$/.test(profileId)) throw Error('Selecciona un perfil válido.')
  const rows = await readList(profileId, '/reports/history', signal)
  signal.throwIfAborted()
  const result = history.safeParse(rows.filter(row => row.status !== 'draft'))
  if (!result.success) throw Error('No se pudo verificar el historial del perfil.')
  return result.data
}
