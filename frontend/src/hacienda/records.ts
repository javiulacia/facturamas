import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import type { Profile } from '../types'
import { useRead } from '../hooks/useRead'
import { apiClient } from '../services/api'
import { asSnapshot, type Snapshot } from '../accounting/model'
import { defaults, type Answers } from './rules'

// One document per fiscal year, never a global "current answers" object.
// Neither identity references nor connection results belong to this schema.
const entry = z.object({
  version: z.literal(1),
  revision: z.number().int().positive(),
  savedAt: z.string().datetime(),
  answers: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/), z.string().max(512)),
  checked: z.record(z.string(), z.object({ status: z.enum(['Aplica', 'No aplica']), at: z.string().datetime() })),
}).strict()
export type RecordYear = z.infer<typeof entry>
export type Checked = RecordYear['checked'][string]['status']
export const years = [2025, 2026, 2027]
export function initialYear() {
  const year = new Date().getFullYear()
  return year < 2026 ? 2026 : Math.min(year, 2027)
}
export const storageKey = (profile: Profile, year: number) => {
  if (!profile.id || !years.includes(year)) throw Error('Selecciona el perfil y el ejercicio.')
  return 'fm.hacienda.v1.' + profile.id + '.' + profile.type + '.' + year
}

function raw(key: string) {
  try { return localStorage.getItem(key) }
  catch { return undefined }
}

export function readYear(value: string | null | undefined) {
  if (value === null) return null
  try { return value ? entry.parse(JSON.parse(value)) : undefined }
  catch { return undefined }
}

export function saveYear(key: string, previous: RecordYear | null | undefined, answers: Answers, checked: RecordYear['checked']) {
  const stored = readYear(raw(key))
  if (previous === undefined || stored === undefined) throw Error('No se puede leer el registro local. Se conserva sin modificar.')
  if (stored?.revision !== previous?.revision) throw Error('Otra pestaña cambió el ejercicio. Recarga las respuestas antes de guardar.')
  const record = entry.safeParse({ version: 1, revision: (stored?.revision ?? 0) + 1,
    savedAt: new Date().toISOString(), answers, checked })
  if (!record.success) throw Error('Revisa los campos del cuestionario antes de guardar.')
  try { localStorage.setItem(key, JSON.stringify(record.data)) }
  catch { throw Error('No se ha podido guardar el ejercicio. Comprueba el espacio disponible.') }
  window.dispatchEvent(new Event('fm:fiscal-change'))
}

function subscribe(notify: () => void) {
  window.addEventListener('fm:fiscal-change', notify)
  window.addEventListener('storage', notify)
  return () => {
    window.removeEventListener('fm:fiscal-change', notify)
    window.removeEventListener('storage', notify)
  }
}

export function useYear(profile: Profile, year: number, books?: Snapshot) {
  const key = storageKey(profile, year)
  const value = useSyncExternalStore(subscribe, () => raw(key))
  const stored = useMemo(() => readYear(value), [value])
  const config = books?.config
  const suggestions = useMemo(() => {
    if (!config || Number(config.start.slice(0, 4)) > year) return {}
    return defaults(profile, config)
  }, [config, profile, year])
  return { key, stored, suggestions, answers: stored?.answers ?? suggestions }
}

export function useFiscalBooks(id: string) {
  const [books, setBooks] = useState<Snapshot>()
  // A read-only fetch. Opening the calendar must never generate invoices or
  // require opening a ledger, and an unavailable ledger must not block it.
  const read = useCallback(async (signal: AbortSignal) => {
    const { data } = await apiClient.get<Snapshot>('/accounting', { signal, headers: { 'X-Profile-Id': id } })
    return asSnapshot(data)
  }, [id])
  const { status, reload } = useRead(read, setBooks)
  return { books: status === 'ready' ? books : undefined, status, reload }
}

export function indications(books: Snapshot | undefined, year: number) {
  const hints: Record<string, string> = {}
  if (!books) return hints
  const inYear = (item: {date: string}) => item.date.startsWith(year + '-')
  const posted = books.entries.filter(e => inYear(e) && !e.reversed && !e.reverses)
  // Without an active ledger Go returns source documents but no pending entries.
  const sources = books.config ? books.pending : books.items
  const docs = [...posted, ...sources.filter(inYear)]
  if (docs.some(e => e.kind === 'sale' && e.taxes?.some(t => t.withholding))) {
    hints.retained = 'Hay ventas con retención. Comprueba el porcentaje del período de referencia.'
  }
  if (docs.some(e => (e.kind === 'expense' || e.kind === 'purchase') && e.taxes?.some(t => t.withholding)) ||
    posted.some(e => e.lines.some(l => l.account.startsWith('4751') && l.credit > 0))) {
    hints.withholding = 'Hay indicios de retenciones practicadas. Revisa el tipo de renta y cuándo se pagó.'
  }
  if (posted.some(e => e.lines.some(l => l.account.startsWith('621') && l.debit > 0))) {
    hints.rent = 'Hay apuntes de arrendamientos. Comprueba el inmueble y las excepciones.'
  }
  if (posted.some(e => e.special?.mode === 'eu')) hints.eu = 'Hay asientos marcados como intracomunitarios.'
  if (docs.some(e => e.taxes?.some(t => t.vat))) hints.vat = 'Hay documentos con cuota de IVA.'
  return hints
}
