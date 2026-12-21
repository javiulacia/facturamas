import { useEffect, useRef, useState } from 'react'
import { apiClient } from '../services/api'
import type { Invoice, Profile } from '../types'
import { dateInput, formatCurrency, formatDate } from '../utils'
import { draftSchema, mentionedCurrencies, type AssistantDraft } from './model'

interface Props {
  profile: Profile
  draft: AssistantDraft
  onReview: (draft: AssistantDraft) => void
}

interface Suggestion {
  source: string
  fields: Pick<Partial<AssistantDraft>, 'cliente' | 'concepto' | 'precioHora' | 'precioFijo'>
}

type Result = { message: string } | { client: string; taxId: string; suggestions: Suggestion[] }

function normalize(text: string) {
  return text.trim().normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('es')
}

function source(row: Invoice) {
  return [row.number, formatDate(row.issueDate)].filter(Boolean).join(' · ')
}

function suggest(invoices: Invoice[], draft: AssistantDraft, query: string, currency: string): Result {
  const name = normalize(query)
  const issued = invoices.filter(row => row.status === 'issued' || row.status === 'paid')
  let matches = issued.filter(({ client }) => normalize(client.name) === name || normalize(client.taxId) === name)
  // Only a manually entered search can be partial. A name from the proposal
  // must already match exactly, just like the client picker in the editor.
  if (!matches.length && !draft.cliente.trim() && name.length >= 3) {
    matches = issued.filter(({ client }) => normalize(client.name).includes(name))
  }
  const identities = new Set(matches.map(({ client }) => normalize(client.taxId) || client.id))
  if (identities.size > 1 || identities.has(undefined) || identities.has('')) {
    return { message: 'No se puede identificar a un único cliente. Comprueba el NIF en el formulario.' }
  }
  const rows = matches.filter(row => row.currency === currency)
    .sort((a, b) => dateInput(b.issueDate).localeCompare(dateInput(a.issueDate)))
  if (!rows.length) return { message: 'No hay facturas para ese cliente en ' + currency + '.' }

  const client = rows[0].client
  const missingClient = !draft.cliente.trim()
  const cliente = draft.cliente.trim() || (normalize(client.taxId) === name ? client.taxId : client.name)
  const concept = normalize(draft.concepto)
  const prompt = normalize(draft.prompt)
  // A number the parser did not resolve could be the requested price.
  const unclassified = prompt.replace(normalize(cliente), '').replace(/\d+(?:[.,]\d+)? *(?:horas?|hrs?|h|días?|dias?)\b/g, '')
  const addPrice = draft.precioHora == null && !/\d/.test(unclassified)
  const hourly = draft.horas != null || (draft.precioHora != null && !draft.precioFijo) || /\b(?:horas?|hrs?|h)\b/.test(prompt)
  const fixed = draft.precioFijo || /\bprecio (?:fijo|cerrado)\b/.test(prompt)
  const suggestions: Suggestion[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const service = row.billingUnit === 'service'
    if (service ? hourly : row.billingUnit !== 'hours' || fixed) continue
    for (const line of row.lines) {
      const description = normalize(line.description)
      if (!description || (concept && concept !== description)) continue
      if (!Number.isFinite(line.quantity) || line.quantity <= 0 || (service && line.quantity !== 1)) continue
      const fields: Suggestion['fields'] = {}
      if (missingClient) fields.cliente = cliente
      if (!concept) fields.concepto = line.description.trim()
      if (addPrice && Number.isFinite(line.unitPrice) && line.unitPrice > 0) {
        fields.precioHora = line.unitPrice
        if (service) fields.precioFijo = true
      }
      if (!fields.concepto && fields.precioHora == null) continue
      if (!draftSchema.safeParse({ ...draft, ...fields }).success) continue
      const key = JSON.stringify([description, fields.precioHora, fields.precioFijo])
      if (seen.has(key)) continue
      seen.add(key)
      suggestions.push({ fields, source: source(row) })
      if (suggestions.length === 3) return { client: client.name, taxId: client.taxId.trim(), suggestions }
    }
  }
  if (!suggestions.length && missingClient && cliente && draftSchema.safeParse({ ...draft, cliente }).success) {
    suggestions.push({ fields: { cliente }, source: source(rows[0]) })
  }
  return suggestions.length ? { client: client.name, taxId: client.taxId.trim(), suggestions }
    : { message: 'No hay líneas compatibles. Revisa el concepto, la unidad y el precio en el formulario.' }
}

export default function DraftMemory({ profile, draft, onReview }: Props) {
  const currency = (profile.defaultCurrency || 'EUR').toUpperCase()
  if (!profile.id?.trim() || draft.schedule || !/^[A-Z]{3}$/.test(currency)) return null
  if (mentionedCurrencies(draft.prompt).some(code => code !== currency)) return null
  if (draft.cliente.trim() && draft.concepto.trim() && draft.precioHora != null) return null
  return <Lookup key={JSON.stringify([profile.id, currency, draft])} profileId={profile.id}
    currency={currency} draft={draft} onReview={onReview} />
}

function Lookup({ profileId, currency, draft, onReview }: Omit<Props, 'profile'> & { profileId: string; currency: string }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(false)
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])
  const client = draft.cliente.trim() || query.trim()

  function forget() {
    job.current?.abort()
    setQuery('')
    setResult(null)
    setLoading(false)
  }

  async function consult() {
    if (!client || loading) return
    const controller = new AbortController()
    job.current = controller
    setLoading(true)
    try {
      // The regular list helper also generates due invoices. This read must never do so.
      const { data } = await apiClient.get<Invoice[]>('/invoices', {
        headers: { 'X-Profile-Id': profileId }, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!Array.isArray(data) || data.some(row => row.profileId !== profileId)) throw Error()
      setResult(suggest(data, draft, client, currency))
    } catch {
      if (!controller.signal.aborted) setResult({ message: 'No se pudo consultar el historial del perfil.' })
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return <section className="ai-answer" aria-label="Historial de facturación">
    <p>Consulta las facturas de este perfil para completar campos vacíos. El historial se queda en este Mac y no se envía al modelo.</p>
    {!draft.cliente.trim() && !result && <label>Cliente del historial
      <input type="text" autoComplete="off" maxLength={250} placeholder="Nombre o NIF" value={query} disabled={loading}
        onChange={event => setQuery(event.target.value)} />
    </label>}
    <div className="ai-actions">
      {!result && !loading && <button className="prefs-btn" type="button" disabled={!client} onClick={consult}>
        Consultar historial
      </button>}
      {loading && <span role="status">Consultando…</span>}
      {(loading || result || query) && <button className="prefs-btn" type="button" onClick={forget}>
        {loading ? 'Cancelar consulta' : 'Olvidar sugerencias'}
      </button>}
    </div>
    {result && ('message' in result ? <p role="status">{result.message}</p> : <>
      <p>{result.client} · {result.taxId || 'Selecciona la ficha al revisar'} · {currency} · Revisa antes de guardar</p>
      {result.suggestions.map(({ fields, source }, index) => <div key={index} className="ai-actions">
        <p>{source}</p>
        <button type="button" className="prefs-btn whitespace-normal break-words" onClick={() => {
          forget()
          onReview({ ...draft, ...fields, sourceTaxId: result.taxId })
        }}>
          Revisar con {[fields.cliente, fields.concepto, fields.precioHora != null &&
            formatCurrency(fields.precioHora, currency) + (fields.precioFijo ? ' por servicio' : '/h')].filter(Boolean).join(' · ')}
        </button>
      </div>)}
    </>)}
  </section>
}
