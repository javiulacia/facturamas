import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ShieldCheck, Sparkles } from 'lucide-react'
import type { Profile } from '../types'
import { checkCurrency, draftSchema, request, setEnabled, useAvailability, useEnabled, type AssistantDraft, type DraftKind, type AssistantMode } from './model'
import Queries from './Queries'
import { scheduleDraft, scheduleRule } from './schedule'
import './assistant.css'

export function AssistantSettings({ profile }: { profile: Profile }) {
  const id = profile.id!
  const enabled = useEnabled(id)
  const { status, refresh } = useAvailability()
  return <section className="prefs-panel">
    <h2><Sparkles />Apple Intelligence</h2>
    <p>La IA trabaja en este Mac con el texto que envías o el justificante que elijas en Gastos. Revisa cada propuesta antes de guardarla.</p>
    {window.invoicesDesktop?.assistant ? <>
      <label className="flex items-center gap-2"><input type="checkbox" disabled={!status?.available} checked={enabled}
        onChange={event => setEnabled(id, event.target.checked)} />Usar el asistente en {profile.name}</label>
      <Availability status={status} refresh={refresh} />
    </> : <p>Disponible en Facturamas para macOS con Apple Intelligence.</p>}
    <p>Requiere macOS 26 o posterior, Apple Intelligence activado y el modelo local descargado. Puedes seguir utilizando los formularios manuales.</p>
  </section>
}

function Availability({ status, refresh }: ReturnType<typeof useAvailability>) {
  if (!status) return <p role="status">Comprobando el modelo local…</p>
  if (status.available) return <p className="flex items-center gap-2"><ShieldCheck size={16} />Modelo disponible en este Mac</p>
  return <div role="status"><p>{status.reason || 'Apple Intelligence no está disponible.'}</p>
    <button className="prefs-btn" onClick={refresh}>Volver a comprobar</button></div>
}

interface Props {
  profile: Profile
  initial?: AssistantMode
  review: (kind: DraftKind, draft: AssistantDraft) => void
}

export default function Assistant({ profile, initial = 'invoices', review }: Props) {
  const id = profile.id!
  const enabled = useEnabled(id)
  const availability = useAvailability()
  const [kind, setKind] = useState(initial)
  const recurring = kind === 'invoice-schedules'
  const [prompts, setPrompts] = useState<Partial<Record<DraftKind, string>>>({})
  const prompt = kind === 'query' ? '' : prompts[kind] || ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef<AbortController>()
  useEffect(() => {
    setBusy(false)
    return () => job.current?.abort()
  }, [enabled])

  function choose(mode: AssistantMode) {
    setError('')
    setKind(mode)
  }

  async function prepare() {
    if (kind === 'query' || busy || !prompt.trim() || !availability.status?.available) return
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    setError('')
    try {
      checkCurrency(prompt, profile.defaultCurrency || 'EUR')
      const schedule = recurring ? scheduleRule(prompt, profile.defaultCurrency || 'EUR') : undefined
      const draft = await request(id, 'draft', prompt.trim(), draftSchema, controller.signal)
      const proposal = { ...draft, prompt }
      if (!controller.signal.aborted) review(kind, schedule ? scheduleDraft(proposal, schedule) : proposal)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Revisa la petición.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <article className="fm-assistant">
    <header><Sparkles /><h1>Asistente</h1></header>
    <p>{profile.name} · {profile.defaultCurrency}</p>
    {!enabled ? <AssistantSettings profile={profile} /> : <>
      <Availability {...availability} />
      <div className="ai-modes">
        <button disabled={busy} aria-pressed={kind === 'invoices'} onClick={() => choose('invoices')}>Factura</button>
        <button disabled={busy} aria-pressed={kind === 'budgets'} onClick={() => choose('budgets')}>Presupuesto</button>
        <button disabled={busy} aria-pressed={recurring} onClick={() => choose('invoice-schedules')}>Programación</button>
        <button disabled={busy} aria-pressed={kind === 'query'} onClick={() => choose('query')}>Consultar facturas</button>
      </div>
      {kind === 'query' ? <Queries key={id} profileId={id} /> : <form onSubmit={event => { event.preventDefault(); void prepare() }}>
        <label>{recurring ? 'Indica el cliente, el servicio, el precio y la frecuencia semanal o mensual' : 'Describe el trabajo, el cliente y el precio fijo o por hora, en cualquier orden'}
          <textarea maxLength={4000} value={prompt} disabled={busy} onChange={e => setPrompts({ ...prompts, [kind]: e.target.value })}
            placeholder={recurring ? 'Para Taller Norte, mantenimiento por 500 ' + (profile.defaultCurrency || 'EUR') + ' cada día 1.' :
              'A Taller Norte le hice 3 horas y media de soporte a 65 por hora, con un plazo de 30 días.'}
            onKeyDown={e => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); void prepare() } }} />
        </label>
        <footer>
          <span>{recurring ? 'La emisión automática empieza desactivada. Revisa las fechas en el borrador.' : 'Indica una línea sin IVA. Podrás añadir más y revisar los impuestos en el borrador.'}</span>
          {busy ? <button className="prefs-btn" type="button" onClick={() => { job.current?.abort(); setBusy(false) }}>Cancelar</button> :
            <button type="submit" className="prefs-btn primary" disabled={!prompt.trim() || !availability.status?.available}>
              Preparar borrador <ArrowRight size={16} />
            </button>}
        </footer>
        {busy && <p role="status">Preparando el borrador en este Mac…</p>}
        {error && <p role="alert">{error}</p>}
      </form>}
    </>}
  </article>
}
