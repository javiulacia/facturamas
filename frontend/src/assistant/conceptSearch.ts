import { z } from 'zod'
import { words } from './domain/entitySearch'
import { readHistory, type HistoryInvoice } from './historyReader'
import { request } from './native'

type Line = HistoryInvoice['lines'][number]
export type Hit = { invoice: HistoryInvoice; line: Line; via?: string; score: number }
export type Search = { text: string; from: string; to: string; expand: boolean; taxId?: string }
const synonyms = z.object({ terms: z.array(z.string().trim().min(3).max(60).regex(/^[\p{L}\p{M} ]+$/u)).max(5) }).strict()
const stop = new Set(['en', 'por', 'para', 'el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'a', 'y', 'con'])
function tokens(text: string) { return [...new Set(words(text).filter(w => !stop.has(w)))] }

export function rankHistory(rows: HistoryInvoice[], query: Search, terms: string[], profile: string) {
  const exact = tokens(query.text)
  const related = terms.map(term => ({ term, tokens: tokens(term) })).filter(item => item.tokens.length)
  const hits: Hit[] = []
  for (const invoice of rows) {
    if (invoice.profileId !== profile) throw Error('Se descartó una respuesta de otro perfil.')
    if ((query.from && invoice.issueDate < query.from) || (query.to && invoice.issueDate > query.to) ||
      (query.taxId && invoice.client.taxId.trim().toUpperCase() !== query.taxId.trim().toUpperCase())) continue
    for (const line of invoice.lines) {
      const current = tokens(line.description)
      const count = (keys: string[]) => keys.filter(key => current.includes(key)).length
      const matches = count(exact)
      const direct = matches && matches === exact.length
      const via = direct ? undefined : related.find(item => count(item.tokens) === item.tokens.length)?.term
      if (!direct && !via) continue
      const score = (direct ? 2 : 1) + matches / (1 + current.length)
      hits.push({ invoice, line, via, score })
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.invoice.issueDate.localeCompare(a.invoice.issueDate))
}

export async function searchConcepts(profile: string, search: Search, signal: AbortSignal) {
  const text = search.text.trim()
  if (text.length < 3 || text.length > 180 || !tokens(text).length) throw Error('Escribe un concepto más concreto.')
  if (search.from && search.to && search.from > search.to) throw Error('Revisa el intervalo de fechas.')
  const rows = await readHistory(profile, signal)
  let terms: string[] = []
  let unavailable = false
  if (search.expand && rows.length) {
    try {
      // Only a phrase typed by the user. Database text is never a prompt.
      terms = (await request(profile, 'concepts', text, synonyms, signal)).terms
    } catch { signal.throwIfAborted(); unavailable = true }
  }
  signal.throwIfAborted()
  return { hits: rankHistory(rows, search, terms, profile), terms, unavailable }
}
