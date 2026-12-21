import { useEffect, useRef, useState } from 'react'
import { readList } from './profileReader'
import type { Profile } from '../types'
import { formatCurrency, formatDate } from '../utils'
import { suggest, type HistoryResult } from './domain/history'
import { mentionedCurrencies, type AssistantDraft } from './domain/documents'

interface Props {
  profile: Profile
  draft: AssistantDraft
  onApply?: (draft: AssistantDraft) => void
  onReview: (draft: AssistantDraft) => void
}

export default function DraftMemory({ profile, draft, onReview, onApply }: Props) {
  const currency = (profile.defaultCurrency || 'EUR').toUpperCase()
  if (!profile.id?.trim() || draft.schedule || !/^[A-Z]{3}$/.test(currency)) return null
  if (mentionedCurrencies(draft.prompt).some(code => code !== currency)) return null
  if (draft.cliente.trim() && draft.concepto.trim() && draft.precioHora != null) return null
  return <Lookup key={JSON.stringify([profile.id, currency, draft])} profileId={profile.id}
    currency={currency} draft={draft} onReview={onReview} onApply={onApply} />
}

function Lookup({ profileId, currency, draft, onReview, onApply }: Omit<Props, 'profile'> & { profileId: string; currency: string }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<HistoryResult | null>(null)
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
      const data = await readList(profileId, '/invoices', controller.signal)
      if (controller.signal.aborted) return
      setResult(suggest(data, draft, client, currency, profileId))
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
      {result.suggestions.map(({ fields, source, count }, index) => {
        const label = [fields.cliente, fields.concepto, fields.precioHora != null &&
          formatCurrency(fields.precioHora, currency) + (fields.precioFijo ? ' por servicio' : '/h')].filter(Boolean).join(' · ')
        const choose = (action: Props['onReview']) => {
          forget()
          action({ ...draft, ...fields, sourceTaxId: result.taxId })
        }
        return <div key={index} className="ai-actions">
          <p>{count > 1 && count + ' facturas · Última '}{[source.number, source.date && formatDate(source.date)].filter(Boolean).join(' · ')}</p>
          <button type="button" className="prefs-btn whitespace-normal break-words" onClick={() => choose(onReview)}>
            Revisar con {label}
          </button>
          {onApply && <button type="button" className="prefs-btn" aria-label={'Usar en el chat · ' + label}
            onClick={() => choose(onApply)}>Usar en el chat</button>}
        </div>
      })}
    </>)}
  </section>
}
