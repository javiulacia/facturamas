import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CalendarClock, FilePenLine, FileText, MessageCircle, Search, Sparkles } from 'lucide-react'
import type { Profile } from '../types'
import { AssistantSettings } from './AssistantSettings'
import { useAvailability, useEnabled } from './model'
import type { AssistantDraft, DraftKind, AssistantMode } from './domain/documents'
import { useRefreshOnChange } from '../workspace/refresh'
import Queries, { invalidateMemory, type ConversationMemory } from './Queries'
import { prepareDraft } from './conversation'
import './assistant.css'

interface Props {
  profile: Profile
  initial?: AssistantMode
  review: (kind: DraftKind, draft: AssistantDraft) => void
}

const modes = [
  ['chat', 'Chat', MessageCircle], ['invoices', 'Factura', FileText], ['budgets', 'Presupuesto', FilePenLine],
  ['invoice-schedules', 'Programación', CalendarClock], ['query', 'Consultar facturas', Search],
] as const

export default function Assistant(props: Props) {
  const { profile } = props
  const enabled = useEnabled(profile.id!)
  if (!enabled) return <article className="fm-assistant ai-disabled">
    <h1><Sparkles />Asistente</h1>
    <AssistantSettings profile={profile} />
  </article>
  return <Workspace key={profile.id + '-' + profile.defaultCurrency} {...props} />
}

function Workspace({ profile, initial = 'chat', review }: Props) {
  const id = profile.id!
  const availability = useAvailability()
  const [kind, setKind] = useState(initial)
  const recurring = kind === 'invoice-schedules'
  const chatMemory = useRef<ConversationMemory>()
  const queryMemory = useRef<ConversationMemory>()
  useRefreshOnChange(() => {
    // The mounted mode also invalidates its own cards and cancels pending work.
    if (kind !== 'chat') chatMemory.current = invalidateMemory(chatMemory.current)
    if (kind !== 'query') queryMemory.current = invalidateMemory(queryMemory.current)
  })
  const [prompts, setPrompts] = useState<Partial<Record<DraftKind, string>>>({})
  const conversational = kind === 'query' || kind === 'chat'
  const prompt = conversational ? '' : prompts[kind] || ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])

  function choose(mode: AssistantMode) {
    setError('')
    setKind(mode)
  }

  async function prepare() {
    if (conversational || busy || !prompt.trim() || !availability.status?.available) return
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    setError('')
    try {
      const draft = await prepareDraft(profile, kind, prompt, controller.signal)
      if (!controller.signal.aborted) review(kind, draft)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Revisa la petición.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <article className="fm-assistant" aria-label="Asistente">
    <header className="ai-header">
      <nav className="ai-modes" aria-label="Modo del asistente">
        {modes.map(([value, name, Icon]) => <button key={value} disabled={busy}
          aria-pressed={kind === value} onClick={() => choose(value)}>
          <Icon size={16} aria-hidden="true" />{name}
        </button>)}
      </nav>
      {availability.status?.stale
        ? <button className="prefs-btn" onClick={availability.refresh}>Volver a comprobar el modelo</button>
        : <span className="ai-online" title="Apple Intelligence disponible en este Mac">En este Mac</span>}
    </header>
    {conversational ? <Queries key={kind} memory={kind === 'chat' ? chatMemory : queryMemory} profileId={id} profileName={profile.name} currency={profile.defaultCurrency}
      chat={kind === 'chat' ? { profile, review } : undefined} /> :
      <div className="ai-manual">
        <p>{profile.name} · {profile.defaultCurrency}</p>
        <h1>{recurring ? 'Nueva programación' : kind === 'budgets' ? 'Nuevo presupuesto' : 'Nueva factura'}</h1>
        <form onSubmit={event => { event.preventDefault(); void prepare() }}>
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
      </form></div>}
  </article>
}
