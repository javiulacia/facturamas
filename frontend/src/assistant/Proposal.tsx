import { PreferenceSuggestion, RememberAlias } from './PreferenceSuggestion'
import { useEffect, useRef, useState } from 'react'
import { Undo2 } from 'lucide-react'
import DraftMemory from './DraftMemory'
import type { Chat } from './conversation'
import type { AssistantDraft, Proposal as DraftProposal } from './domain/documents'
import { calculateLineAmounts, formatCurrency } from '../utils'
import { readList } from './profileReader'
import { matchingDraftClients } from './domain/customers'
import type { Client } from '../types'

const labels = { invoices: 'factura', budgets: 'presupuesto', 'invoice-schedules': 'programación' }
type Props = {
  chat: Chat
  reply: DraftProposal
  previous?: DraftProposal
  undo?: () => void
  select?: (draft: AssistantDraft) => void
  useHistory?: (draft: AssistantDraft) => void
}

function IdentifyClient({ chat, reply: { draft }, select }: Props) {
  const [matches, setMatches] = useState<Client[]>()
  const [state, setState] = useState<'waiting' | 'loading' | 'error'>('waiting')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])
  const id = chat.profile.id
  if (!id || !draft.cliente || !select || draft.sourceTaxId) return null
  async function search() {
    if (!id || job.current) return
    const controller = new AbortController()
    job.current = controller
    setState('loading')
    try {
      const data = await readList(id, '/clients', controller.signal)
      if (!controller.signal.aborted) {
        setMatches(matchingDraftClients(data, id, draft))
        setState('waiting')
      }
    } catch {
      if (!controller.signal.aborted) setState('error')
    } finally { job.current = undefined }
  }
  if (!matches) return <button className="prefs-btn" disabled={state === 'loading'} onClick={() => void search()}>
    {state === 'loading' ? 'Buscando…' : state === 'error' ? 'Reintentar búsqueda' : 'Comprobar cliente'}
  </button>
  if (!matches.length) return <span>Elige la ficha en el formulario al revisar.</span>
  return <>{matches.map(row => <button key={row.taxId} className="prefs-btn"
    onClick={() => select({ ...draft, cliente: row.name, sourceTaxId: row.taxId })}>Elegir {row.name} · {row.taxId}</button>)}</>
}

export default function Proposal(props: Props) {
  const { chat, reply, previous, undo } = props
  const { draft, kind } = reply
  const { cliente, vencimientoDias, schedule } = draft
  const before = previous?.draft
  const currency = chat.profile.defaultCurrency || 'EUR'
  const lines = draft.lines ?? [draft]
  const old = before?.lines ?? (before ? [before] : [])
  const cents = lines.map(line => {
    const quantity = line.precioFijo ? 1 : line.horas
    if (quantity == null || line.precioHora == null) return null
    return Math.round(calculateLineAmounts(quantity, line.precioHora, 0, 0).subtotal * 100)
  })
  const total = cents.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  return <section className="ai-answer ai-proposal" aria-label="Borrador actual">
    <span className="ai-metric" data-changed={!!previous && previous.kind !== kind}>Propuesta de {labels[kind]} · Sin guardar</span>
    <strong data-changed={!!before && (before.cliente !== cliente || before.sourceTaxId !== draft.sourceTaxId)}>
      {cliente || 'Cliente por completar'}{draft.sourceTaxId && ' · ' + draft.sourceTaxId}
    </strong>
    {lines.map((line, i) => {
      const price = schedule?.servicePrice ?? line.precioHora
      const fixed = line.precioFijo || schedule?.servicePrice != null
      const last = old[i]
      const changed = before && (!last || last.horas !== line.horas || last.precioHora !== line.precioHora || !!last.precioFijo !== !!line.precioFijo)
      return <div key={i} className="ai-draft-line">
        <p data-changed={!!before && last?.concepto !== line.concepto}>{lines.length > 1 && (i + 1) + '. '}{line.concepto || 'Concepto por completar'}</p>
        <div data-changed={changed}>{fixed ? 'Servicio' : line.horas == null ? 'Horas por completar' : String(line.horas).replace('.', ',') + ' h'} · {price == null
          ? 'Precio por completar' : formatCurrency(price, currency) + (fixed ? '' : '/h')} sin IVA</div>
      </div>
    })}
    {vencimientoDias != null && <p data-changed={!!before && before.vencimientoDias !== vencimientoDias}>
      {kind === 'budgets' ? 'Validez de ' : 'Plazo de pago de '}{vencimientoDias} días</p>}
    {schedule && <p>En pausa · Cada {schedule.interval} {schedule.frequency === 'weekly' ? 'semana' : 'mes'}{schedule.interval > 1
      ? schedule.frequency === 'weekly' ? 's' : 'es' : ''} · {schedule.startDate || 'Inicio por definir'}</p>}
    {!schedule && !cents.includes(null) && Number.isSafeInteger(total) &&
      <div className="ai-draft-total">Base sin IVA <b>{formatCurrency(total / 100, currency)}</b></div>}
    <div className="ai-draft-actions">
      <button className="prefs-btn primary" onClick={() => chat.review(kind, draft)}>Revisar {labels[kind]}</button>
      {previous && undo && <button className="prefs-btn" onClick={undo}><Undo2 size={15} /> Deshacer último cambio</button>}
      {!schedule && <IdentifyClient {...props} />}
      {draft.sourceTaxId && <RememberAlias key={draft.sourceTaxId}
        profileId={chat.profile.id!} currency={currency} draft={draft} />}
    </div>
    {draft.sourceTaxId && props.useHistory && <PreferenceSuggestion key={draft.sourceTaxId}
      profileId={chat.profile.id!} currency={currency} proposal={props.reply} apply={props.useHistory} />}
    {!schedule && !draft.lines && !draft.repeat && <DraftMemory profile={chat.profile} draft={draft}
      onApply={draft.sourceTaxId ? props.useHistory : undefined} onReview={proposal => chat.review(kind, proposal)} />}
  </section>
}
