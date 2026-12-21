import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { isAxiosError } from 'axios'
import { invoicesAPI } from '../services/api'
import { formatCurrency as money, formatDate } from '../utils'
import { downloadFile } from '../utils/download'
import CompareYears from './CompareYears'
import { comparisonYears, type ComparisonYears } from './comparison'
import { followUp, singleCustomer } from './reports'
import { respond, type Chat, type Reply, type ReportAnswer } from './conversation'
import Proposal from './Proposal'
import LookupAnswer from './LookupAnswer'
import RepeatPlan from './RepeatPlan'
import RecurringPlan from './RecurringPlan'

const examples = [
  'Busca al cliente Taller Norte', 'Factura número 28', 'Presupuestos abiertos', 'Próximas programaciones',
]

const chatExamples = [...examples, 'IVA de este trimestre', 'Resultado contable de este año',
  'Gastos sin contabilizar', 'Movimientos sin conciliar',
  'Repite la última factura de Taller Norte', 'Prepara las facturas recurrentes del próximo mes']

type Entry = { id: number; reply: Reply }

function Result({ answer }: { answer: ReportAnswer }) {
  const { question, filters, data, query, metric } = answer
  const { items, totals, ranking } = data
  const requested = question.toLowerCase().match(/\b(\d{1,2}|cinco|diez) (?:mejores|principales) clientes\b/)?.[1]
    ?? question.toLowerCase().match(/\btop\s+(\d{1,2})\b/)?.[1]
  const [limit, setLimit] = useState(query.accion === 'ranking' && requested
    ? requested === 'cinco' ? 5 : requested === 'diez' ? 10 : Number(requested) || 20 : 20)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const customer = singleCustomer(items)
  const ranked = new Map<string, typeof ranking>()
  if (query.accion === 'ranking') {
    for (const row of ranking) {
      if (!ranked.has(row.currency)) ranked.set(row.currency, [])
      ranked.get(row.currency)!.push(row)
    }
  }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function download() {
    if (!customer || busy) return
    setBusy(true)
    fail('')
    try {
      const result = await invoicesAPI.downloadZip(items.map(item => item.id), customer.name, customer.taxId)
      if (result.data.type !== 'application/zip' || !result.data.size) throw Error()
      if (mounted.current) downloadFile(result.data, decodeURIComponent(result.headers['x-archive-name'] || 'facturas.zip'))
    } catch { fail('No se pudo preparar el ZIP. Revisa la selección en Facturas.') }
    finally { setBusy(false) }
  }
  return <section className="ai-answer">
    <h2>{question}</h2>
    <p>{filters}</p>
    <span className="ai-metric">{metric.label}</span>
    <div role="status">{items.length ? totals.map(t =>
      <strong key={t.currency}>{money(t.amount, t.currency)} · {t.count} {t.count === 1 ? 'factura' : 'facturas'}</strong>) : 'No hay facturas con estos filtros.'}</div>
    {query.estado !== 'all' && <p>Según el estado actual de cada factura y su fecha de emisión. Los importes incluyen la factura completa, incluso si hay pagos parciales.</p>}
    {Array.from(ranked, ([currency, rows]) => <section key={currency}>
      <h3>Clientes por facturación en {currency}</h3>
      <ol>{rows.slice(0, limit).map((r, i) =>
        <li key={i}>{i + 1}. {r.client.name} · {r.count} facturas · {money(r.amount, r.currency)}</li>)}</ol>
    </section>)}
    {query.accion !== 'ranking' && items.slice(0, limit).map(row =>
      <Link to={'/invoices/' + row.id} key={row.id}>
        <span>{row.number} · {row.client.name}</span><span>{formatDate(row.issueDate)} · {row.status === 'paid' ? 'Cobrada' : 'Pendiente'}</span>
        <b>{money(row[metric.field]!, row.currency)}</b>
      </Link>)}
    {(query.accion === 'ranking' ? [...ranked.values()].some(rows => rows.length > limit) : limit < items.length) &&
      <button className="prefs-btn" onClick={() => setLimit(limit + 20)}>Ver más</button>}
    {customer ? <button className="prefs-btn" disabled={busy} onClick={download}>
      {busy ? 'Preparando…' : 'Descargar ZIP de ' + customer.name}</button> :
      query.accion === 'zip' && <p>Para preparar un ZIP, filtra por un único cliente.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export default function Queries({ profileId, chat }: { profileId: string; chat?: Chat }) {
  const [question, setQuestion] = useState('')
  const counter = useRef(0)
  const [comparison, resetComparison] = useState(0)
  const [compare, setCompare] = useState(false)
  const [years, setYears] = useState<ComparisonYears>()
  const [answers, remember] = useState<Entry[]>([])
  const [previousTaxId, setPreviousTaxId] = useState<string>()
  const [context, setContext] = useState<ReportAnswer>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])
  async function ask() {
    if (!question.trim() || busy) return
    const annual = comparisonYears(question)
    if (annual) {
      resetComparison(value => value + 1)
      setYears(annual)
      setPreviousTaxId(undefined)
      setContext(undefined)
      setCompare(true)
      setQuestion('')
      fail('')
      return
    }
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    fail('')
    try {
      const reply = await respond(profileId, question.trim(), controller.signal, context?.query, chat?.profile, previousTaxId)
      if (!controller.signal.aborted) {
        setCompare(false)
        const entry = { reply, id: ++counter.current }
        const taxId = reply.type === 'lookup' ? reply.result.customerTaxId
          : reply.type === 'report' ? singleCustomer(reply.report.data.items)?.taxId : undefined
        setPreviousTaxId(taxId)
        setContext(reply.type === 'report' ? reply.report : undefined)
        remember(history => [entry, ...history.slice(0, 4)])
        setQuestion('')
      }
    } catch (reason) {
      if (!controller.signal.aborted) setPreviousTaxId(undefined)
      if (!controller.signal.aborted) fail(reason instanceof Error && !isAxiosError(reason)
        ? reason.message : 'No se pudo completar la consulta. Vuelve a intentarlo.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <>
    <form onSubmit={event => { event.preventDefault(); void ask() }}>
      <label>{chat ? '¿Qué quieres consultar o preparar?' : 'Pregunta por fechas de emisión, importes, clientes o cobros'}
        <textarea value={question} maxLength={4000} placeholder={chat ? 'Prepara un presupuesto para Taller Norte por 850 € de diseño' : '¿Cuánto he facturado este trimestre?'}
          onChange={event => setQuestion(event.target.value)} disabled={busy}
          onKeyDown={event => { if (event.key === 'Enter' && event.metaKey) { event.preventDefault(); void ask() } }} />
      </label>
      {!question && <div className="ai-examples" aria-label="Ejemplos de consulta">
        {(chat ? chatExamples : examples).map(example => <button key={example} type="button" disabled={busy}
          onClick={() => setQuestion(example)}>{example}</button>)}
      </div>}
      <footer>
        <span>{context ? 'Puedes continuar con «¿Y en noviembre?» o hacer otra pregunta completa.'
          : chat ? 'Consulta tus ventas o prepara una factura, un presupuesto o una programación.'
            : 'Prueba a preguntar por un cliente, un periodo o el importe sin IVA.'}</span>
        {busy ? <button type="button" className="prefs-btn" onClick={() => { job.current?.abort(); setBusy(false) }}>Cancelar</button> :
          <button type="submit" className="prefs-btn primary" disabled={!question.trim()}>{chat ? 'Enviar' : 'Consultar'}</button>}
      </footer>
      {chat && previousTaxId && /\b(?:este|ese|dicho|mismo) cliente\b/i.test(question) &&
        <p className="ai-context">Cliente de la última consulta · NIF {previousTaxId}</p>}
      {context && followUp(question) && <p className="ai-context">Partiré de la última consulta · {context.metric.label} · {context.filters}</p>}
      {busy && <p role="status">{chat ? 'Interpretando en este Mac…' : 'Consultando…'}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
    <div className="ai-actions">
      <button className="prefs-btn" aria-expanded={compare} disabled={busy}
        onClick={() => {
          setYears(undefined)
          setPreviousTaxId(undefined)
          setContext(undefined)
          setCompare(!compare)
        }}>{compare ? 'Cerrar comparación' : 'Comparar años'}</button>
      {(answers.length > 0 || compare) && <button disabled={busy} onClick={() => {
        remember([])
        setCompare(false)
        setYears(undefined)
        setPreviousTaxId(undefined)
        setContext(undefined)
        fail('')
        setQuestion('')
      }}>Limpiar conversación</button>}
    </div>
    {compare && <CompareYears key={comparison} profileId={profileId} initial={years} />}
    {answers.map(({ id, reply }) => reply.type === 'report'
      ? <Result key={id} answer={reply.report} />
      : reply.type === 'lookup' ? <LookupAnswer key={id} question={reply.question} result={reply.result} />
      : reply.type === 'calendar' ? chat && <RecurringPlan key={id} question={reply.question} profile={chat.profile} />
      : reply.type === 'repeat' ? chat && <RepeatPlan key={id} reply={reply} chat={chat} />
      : chat && <Proposal key={id} chat={chat} reply={reply} />)}
  </>
}
