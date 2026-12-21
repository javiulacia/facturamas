import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { useRefreshOnChange } from '../workspace/refresh'
import { ArrowUp, Building2, ChartColumn, ChartNoAxesCombined, Lightbulb, LockKeyhole, Pencil, ScanSearch, Search, Sparkles, Square, SquarePen } from 'lucide-react'
import FinanceInsights from './FinanceInsights'
import ConceptFinder from './ConceptFinder'
import EntityFinder from './EntityFinder'
import ChatWelcome from './ChatWelcome'
import CompareYears from './CompareYears'
import { comparisonYears, type ComparisonYears } from './comparison'
import { followUp, reportContinuation } from './reports'
import { availableTasks, nextContext, remember, resume, taskNames } from './workContext'
import type { Work, Reply } from './domain/conversation'
import { selectCustomer } from './customerTool'
import { respond, type Chat } from './conversation'
import { changeClient } from './editProposal'
import { draftQuestion } from './draftTurns'
import { closeChat } from './native'
import Proposal from './Proposal'
import SalesAnswer from './SalesAnswer'
import LookupAnswer from './LookupAnswer'
import RepeatPlan from './RepeatPlan'
import RecurringPlan from './RecurringPlan'

type Entry = { id: number; question: string; reply: Reply | { type: 'error'; text: string } | { type: 'compare'; years?: ComparisonYears } }
// Owned by one profile's assistant workspace, in memory only. Unmounting
// a mode always closes its native worker. Only confirmed turns can resume.
export type ConversationMemory = { question: string; history: Entry[]; context: Work }
type Props = { memory?: React.MutableRefObject<ConversationMemory | undefined>; profileId: string; profileName?: string; currency?: string; chat?: Chat }

type Selection = { taxId?: string; choose: (taxId: string) => void }
function Answer({ reply, profileId, chat, selection }: {
  reply: Entry['reply']; profileId: string; chat?: Chat; selection?: Selection
}) {
  switch (reply.type) {
    case 'undo': return null
    case 'error': return <p role="alert">{reply.text}</p>
    case 'resume':
    case 'recap':
    case 'message': return <p className="ai-text">{reply.text}</p>
    case 'compare': return <CompareYears profileId={profileId} initial={reply.years} />
    case 'report': return <SalesAnswer answer={reply.report} />
    case 'lookup': return <>
      <LookupAnswer result={reply.result} selection={selection} />
      {reply.applied && <p className="ai-text">{draftQuestion(reply.applied)}</p>}
    </>
    case 'calendar': return chat && <RecurringPlan question={reply.question} profile={chat.profile} />
    case 'repeat': return chat && <RepeatPlan reply={reply} chat={chat} />
    case 'client-change': return <p>¿Qué quieres conservar al cambiar a <strong>{reply.cliente}</strong>? El plazo se reiniciará.</p>
    case 'proposal': return <p className="ai-text">{draftQuestion(reply)}</p>
  }
}

const examples = ['Busca al cliente Taller Norte', 'Factura número 28', 'Presupuestos abiertos', 'Próximas programaciones']
const ideas = [...examples, 'Resultado contable de este año', 'Gastos sin contabilizar', 'Movimientos sin conciliar',
  'Repite la última factura de Taller Norte', '¿Cómo descargo las facturas de un cliente?']

function invalidateCards(entries: Entry[]): Entry[] {
  return entries.map(entry => {
    switch (entry.reply.type) {
      case 'report': case 'lookup': case 'calendar': case 'repeat': case 'compare': case 'client-change':
        return { ...entry, reply: { type: 'message', text: 'Los datos del perfil han cambiado. Edita el mensaje para volver a consultar.' } }
      default: return entry
    }
  })
}

function invalidateResults({ proposal, undo, older }: Work): Work {
  return { proposal, undo, older, active: proposal ? 'draft' : undefined, focus: proposal?.kind }
}

export function invalidateMemory(memory?: ConversationMemory): ConversationMemory | undefined {
  return memory && { ...memory, context: invalidateResults(memory.context), history: invalidateCards(memory.history) }
}

export default function Queries({ profileId, profileName, currency, chat, memory }: Props) {
  const [question, setQuestion] = useState(() => memory?.current?.question ?? '')
  const [history, setHistory] = useState<Entry[]>(() => memory?.current?.history ?? [])
  const [partial, setPartial] = useState('')
  const session = useRef<string>()
  const [pending, setPending] = useState('')
  const [panel, setPanel] = useState<'finder' | 'concepts' | 'finance'>()
  const [examplesOpen, toggleExamples] = useState(false)
  const [context, setContext] = useState<Work>(() => memory?.current?.context ?? {})
  const [revision, setRevision] = useState(0)
  const counter = useRef(history[history.length - 1]?.id ?? 0)
  const field = useRef<HTMLTextAreaElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const job = useRef<AbortController>()
  const latest = history[history.length - 1]
  const change = latest?.reply.type === 'client-change' ? latest.reply : context.change
  const currentDraft = context.proposal?.draft
  const tasks = availableTasks(context)
  const report = context.active === 'sales' ? context.report : undefined
  useLayoutEffect(() => {
    // A year comparison loads on mount. Returning to the chat must never
    // restart that read without a new request.
    if (memory) memory.current = { question: pending || question, context,
      history: history.filter(entry => entry.reply.type !== 'compare') }
  }, [memory, pending, question, history, context])
  const comparing = latest?.reply.type === 'compare'
  useRefreshOnChange(() => {
    // Invalidate all old cards, including ZIP actions and customer choices.
    // Keep unsaved work, but never silently submit a previous user's query.
    if (job.current) stop()
    if (session.current) closeChat(profileId, session.current)
    session.current = undefined
    setPanel(undefined)
    setRevision(n => n + 1)
    setContext(invalidateResults)
    setHistory(invalidateCards)
  })
  useEffect(() => () => {
    job.current?.abort()
    if (session.current) closeChat(profileId, session.current)
    session.current = undefined
  }, [profileId])

  function reset() {
    if (session.current) closeChat(profileId, session.current)
    session.current = undefined
    setContext({})
    setHistory([])
    compose('')
  }
  useLayoutEffect(() => {
    const box = feed.current
    if (!box || typeof ResizeObserver === 'undefined') return
    // Keep the latest proposal visible as the window or composer resizes,
    // unless the reader has scrolled back to an earlier message.
    const observer = new ResizeObserver(() => {
      if (box.clientHeight && atBottom.current) box.scrollTop = box.scrollHeight
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const box = feed.current
    const turn = box?.lastElementChild
    if (box && turn && (pending || latest)) {
      // Keep short replies at the bottom, but show long reports from the start.
      box.scrollTop += turn.getBoundingClientRect().top - box.getBoundingClientRect().top - 14
      atBottom.current = box.scrollHeight - box.clientHeight - box.scrollTop < 2
    }
  }, [latest, pending, partial])
  useLayoutEffect(() => {
    const input = field.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 142) + 'px'
  }, [question])

  function closePanel() {
    setPanel(undefined)
    field.current?.focus()
  }

  function compose(value: string) {
    setQuestion(value)
    setPanel(undefined)
    toggleExamples(false)
    field.current?.focus()
  }

  function add(text: string, reply: Entry['reply']) {
    const entry = { question: text, reply, id: ++counter.current }
    setHistory(items => [...items.slice(-19), entry])
  }

  function apply(label: string, reply: Reply) {
    if (job.current) return
    setPanel(undefined)
    if (session.current) closeChat(profileId, session.current)
    session.current = undefined
    setContext(nextContext(context, label, reply))
    add(label, reply.type === 'undo' && context.undo ? context.undo : reply)
    field.current?.focus()
  }

  function compare(text: string, years?: ComparisonYears) {
    if (comparing && !years) setHistory(items => items.slice(0, -1))
    else add(text, { type: 'compare', years })
    setContext({ ...context, active: undefined, focus: undefined, pendingList: undefined, taxId: undefined,
      recent: remember(context, text, 'Comparación de años.') })
    compose('')
  }

  function stop() {
    job.current?.abort()
    session.current = undefined
    job.current = undefined
    setPartial('')
    compose(pending)
    setPending('')
  }

  async function ask() {
    const text = question.trim()
    if (!text || job.current) return
    const annual = comparisonYears(text)
    if (annual) return compare(text, annual)
    const controller = new AbortController()
    job.current = controller
    setPartial('')
    setPending(text)
    compose('')
    try {
      if (chat) session.current ??= crypto.randomUUID()
      const reply = await respond(profileId, text, controller.signal, {
        profile: chat?.profile, work: context, session: session.current, onPartial: setPartial,
      })
      if (controller.signal.aborted) return
      if (reply.type === 'undo') {
        if (!context.undo) throw Error('Ya estás en la primera versión disponible de esta propuesta.')
        if (session.current) closeChat(profileId, session.current)
        session.current = undefined
        setContext(nextContext(context, text, reply))
        add(text, context.undo)
        return
      }
      setContext(nextContext(context, text, reply))
      add(text, reply)
    } catch (reason) {
      if (controller.signal.aborted) return
      const message = reason instanceof Error && !isAxiosError(reason)
        ? reason.message : 'No se pudo completar la consulta. Vuelve a intentarlo.'
      if (session.current) closeChat(profileId, session.current)
      session.current = undefined
      // An interrupted or rejected prompt is never replayed as a completed task.
      add(text, { type: 'error', text: message })
    } finally {
      if (job.current === controller) {
        job.current = undefined
        setPending('')
        field.current?.focus()
      }
    }
  }

  return <div className="ai-room">
    <div className="ai-thread" ref={feed} role="log" aria-label="Conversación" aria-live="polite"
      onScroll={({ currentTarget: box }) => {
        if (box.clientHeight) atBottom.current = box.scrollHeight - box.clientHeight - box.scrollTop < 2
      }}>
      {!history.length && !pending && <ChatWelcome chat={!!chat} choose={compose} />}
      {history.map(({ id, question: message, reply }) => <div key={id} className="ai-turn">
        <div className="ai-mine">
          <button title="Editar y volver a preguntar" aria-label="Editar mensaje" disabled={!!pending}
            onClick={() => compose(message)}><Pencil size={14} /></button>
          <div>{message}</div>
        </div>
        <div className="ai-response">
          <span className="ai-avatar"><Sparkles size={17} /></span>
          <div>
            <b className="ai-speaker">Facturamas</b>
            <Answer reply={reply} chat={chat} profileId={profileId}
              selection={chat && id === latest.id && !pending ? {
                taxId: context.proposal ? context.proposal.draft.sourceTaxId : context.taxId,
                choose: taxId => {
                  const picked = reply.type === 'lookup' && reply.search && reply.result.rows.find(row => row.customerTaxId === taxId)
                  if (context.proposal && picked) {
                    const chosen = selectCustomer(context.proposal, picked.label, taxId)
                    if (chosen.type === 'proposal') apply('Elegir cliente', chosen)
                    else apply('Elegir cliente', chosen)
                  } else {
                    setContext(current => ({ ...current, taxId, selection: taxId }))
                    field.current?.focus()
                  }
                },
              } : undefined} />
            {chat && context.proposal && id === latest.id && !pending && (
              change ? <div className="ai-draft-actions">
                {reply.type !== 'client-change' && <p>Cambio pendiente a <strong>{change.cliente}</strong></p>}
                <button className="prefs-btn" onClick={() => apply('Empezar sin conceptos',
                  changeClient(context.proposal!, change.cliente, false, change.sourceTaxId))}>Empezar sin conceptos</button>
                <button className="prefs-btn" onClick={() => apply('Conservar conceptos y precios',
                  changeClient(context.proposal!, change.cliente, true, change.sourceTaxId))}>Conservar conceptos y precios</button>
                <button className="prefs-btn" onClick={() => apply('Mantener cliente actual', context.proposal!)}>Mantener cliente actual</button>
              </div> : <Proposal key={revision} chat={chat} reply={context.proposal} previous={context.undo}
                undo={() => apply('Deshacer último cambio', { type: 'undo' })}
                useHistory={draft => apply('Usar sugerencia del historial', { ...context.proposal!, draft })}
                select={draft => apply('Elegir cliente', { ...context.proposal!, draft })} />
            )}
            {reply.type === 'error' && <button className="ai-retry" disabled={!!pending}
              onClick={() => compose(message)}>Reformular mensaje</button>}
          </div>
        </div>
      </div>)}
      {pending && <div className="ai-turn">
        <div className="ai-mine"><div>{pending}</div></div>
        <div className="ai-response"><span className="ai-avatar"><Sparkles size={17} /></span>
          {partial ? <div><b className="ai-speaker">Facturamas</b><p className="ai-text">{partial}</p></div>
            : <span className="ai-thinking" role="status">Pensando en este Mac<span>…</span></span>}
        </div>
      </div>}
    </div>
    <div className="ai-dock">
      {panel === 'finance' && !pending && <FinanceInsights profileId={profileId} onClose={closePanel} />}
      {panel === 'concepts' && !pending && <ConceptFinder key={currentDraft?.sourceTaxId}
        profileId={profileId} taxId={currentDraft?.sourceTaxId} onClose={closePanel}
        onChoose={chat && context.proposal && currentDraft?.sourceTaxId && !currentDraft.concepto && !currentDraft.lines &&
          !currentDraft.repeat && !currentDraft.schedule ? concept => apply('Usar concepto del historial',
            { ...context.proposal!, draft: { ...currentDraft, concepto: concept } }) : undefined} />}
      {panel === 'finder' && !pending && <EntityFinder profileId={profileId} onClose={closePanel}
        onSelectCustomer={chat && context.proposal ? (name, taxId) =>
          apply('Elegir cliente', selectCustomer(context.proposal!, name, taxId)) : undefined} />}
      {examplesOpen && <div className="ai-examples" aria-label="Ejemplos de consulta">
        {(chat ? ideas : examples).map(example => <button key={example} type="button" onClick={() => compose(example)}>{example}</button>)}
      </div>}
      {chat && tasks.length > 1 && <div className="ai-tools ai-context" role="group" aria-label="Retomar tarea">
        <span>Retomar</span>
        {tasks.map(target => <button key={target} type="button" disabled={!!pending}
          aria-pressed={context.active === target} onClick={() => apply(taskNames[target], resume(context, target))}>
          {taskNames[target]}
        </button>)}
      </div>}
      {chat && context.taxId && /\b(?:este|ese|dicho|mismo) cliente\b/i.test(question) &&
        <p className="ai-context">Cliente de la última consulta · NIF {context.taxId}</p>}
      {context.active === 'quarter' && context.quarter && question.trim() && <p className="ai-context">
        Última consulta · {context.quarter.period} · {context.quarter.currency}</p>}
      {report && (followUp(question) || reportContinuation(question)) &&
        <p className="ai-context">Última consulta · {report.metric.label} · {report.filters}</p>}
      <form className="ai-composer" onSubmit={event => { event.preventDefault(); void ask() }}>
        <textarea ref={field} aria-label="Mensaje" rows={1} value={question} maxLength={4000}
          placeholder={chat ? 'Escribe un mensaje…' : 'Pregunta por facturas, clientes o cobros…'}
          onChange={event => setQuestion(event.target.value)} readOnly={!!pending}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void ask() }
            if (event.key === 'Escape') { if (pending) stop(); else toggleExamples(false) }
          }} />
        <div className="ai-tools">
          <button type="button" disabled={!!pending} aria-expanded={examplesOpen}
            onClick={() => { setPanel(undefined); toggleExamples(!examplesOpen) }}><Lightbulb size={15} />Ejemplos</button>
          <button type="button" disabled={!!pending} aria-expanded={panel === 'finder'}
            onClick={() => { toggleExamples(false); setPanel(panel === 'finder' ? undefined : 'finder') }}>
            <Search size={15} />Buscar</button>
          <button type="button" disabled={!!pending} aria-expanded={panel === 'concepts'}
            onClick={() => { toggleExamples(false); setPanel(panel === 'concepts' ? undefined : 'concepts') }}>
            <ScanSearch size={15} />Conceptos</button>
          <button type="button" disabled={!!pending} aria-expanded={panel === 'finance'}
            onClick={() => { toggleExamples(false); setPanel(panel === 'finance' ? undefined : 'finance') }}>
            <ChartNoAxesCombined size={15} />Análisis</button>
          <button type="button" aria-expanded={comparing} disabled={!!pending}
            onClick={() => compare('Comparar años')}><ChartColumn size={15} />{comparing ? 'Cerrar comparación' : 'Comparar años'}</button>
          {!!history.length && <button type="button" disabled={!!pending}
            onClick={reset} title="Limpiar conversación">
            <SquarePen size={15} /><span>Limpiar conversación</span>
          </button>}
          {pending ? <button className="ai-send" type="button" onClick={stop} title="Cancelar">
            <Square fill="currentColor" size={14} /><span className="sr-only">Cancelar</span>
          </button> : <button className="ai-send" type="submit" disabled={!question.trim()} title="Enviar con Intro">
            <ArrowUp size={21} strokeWidth={2.2} /><span className="sr-only">{chat ? 'Enviar' : 'Consultar'}</span>
          </button>}
        </div>
      </form>
      <footer className="ai-foot">
        <span><Building2 size={13} />{profileName || chat?.profile.name} · {currency || chat?.profile.defaultCurrency || 'EUR'}</span>
        <span><LockKeyhole size={12} />Apple Intelligence · Procesamiento local</span>
      </footer>
    </div>
  </div>
}
