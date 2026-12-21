import { useCallback, useMemo, useState } from 'react'
import { ChartNoAxesCombined, RefreshCw, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cents } from '../accounting/model'
import { useRead } from '../hooks/useRead'
import { formatCurrency } from '../utils'
import { financeTopics, getFinanceReport, type FinanceQuery, type FinanceReport, type FinanceTopic } from './financeSummary'
import './financeInsights.css'

type Props = { profileId: string; onClose: () => void }

export default function FinanceInsights(props: Props) {
  return <Panel key={props.profileId} {...props} />
}

function Panel({ profileId, onClose }: Props) {
  const current = new Date().getFullYear()
  const [topic, setTopic] = useState<FinanceTopic>('cash')
  const [year, setYear] = useState(current)
  const [days, setDays] = useState(30)
  const [sequence, setSequence] = useState('')
  const [selected, setSelected] = useState<number>()
  const yearly = topic !== 'cash' && topic !== 'risk' && topic !== 'entry'
  const query = useMemo<FinanceQuery>(() => yearly ? { topic, year } : topic === 'cash' ? { topic, days }
    : topic === 'entry' ? { topic, sequence: selected } : { topic }, [topic, yearly, year, days, selected])
  const years = Array.from({ length: current - 1900 }, (_, i) => current - i)
  const seq = Number(sequence)
  const invalid = !!sequence && (!Number.isSafeInteger(seq) || seq < 1)
  return <section className="ai-finance" aria-label="Análisis financiero"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <header>
      <ChartNoAxesCombined size={18} aria-hidden />
      <h2>Análisis financiero</h2>
      <button type="button" aria-label="Cerrar análisis" onClick={onClose}><X size={17} /></button>
    </header>
    <div className="ai-finance-controls">
      <label>Informe
        <select autoFocus value={topic} onChange={e => setTopic(e.target.value as FinanceTopic)}>
          {Object.entries(financeTopics).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {yearly && <label>Año natural
        <select value={year} onChange={e => setYear(Number(e.target.value))}>
          {years.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>}
      {topic === 'cash' && <label>Plazo
        <select value={days} onChange={e => setDays(Number(e.target.value))}>
          {[7, 30, 90].map(value => <option key={value} value={value}>{value} días</option>)}
        </select>
      </label>}
      {topic === 'entry' && <>
        <label>N.º de asiento
          <input type="number" min={1} placeholder="Último" value={sequence} aria-invalid={invalid}
            onChange={e => setSequence(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !invalid) setSelected(seq || undefined) }} />
        </label>
        <button type="button" className="prefs-btn" disabled={invalid} onClick={() => setSelected(seq || undefined)}>Consultar</button>
      </>}
    </div>
    <Results key={JSON.stringify(query)} query={query} profileId={profileId} />
  </section>
}

function Results({ profileId, query }: { profileId: string; query: FinanceQuery }) {
  const [report, setReport] = useState<FinanceReport>()
  const read = useCallback((signal: AbortSignal) => getFinanceReport(profileId, query, signal), [profileId, query])
  const { status, reload } = useRead(read, setReport)
  if (status === 'failed') return <div role="alert">No se han podido verificar los datos del perfil.{' '}
    <button type="button" className="prefs-btn" onClick={reload}>Reintentar</button></div>
  if (status === 'loading' || !report) return <p role="status">Comprobando datos del perfil…</p>
  return <div className="ai-finance-results">
    <div className="ai-finance-caption">
      <p role="status">{report.detail}</p>
      <button type="button" aria-label="Actualizar informe" onClick={reload}><RefreshCw size={15} /></button>
    </div>
    {report.rows.map((row, i) => {
      const pair = <><span>{row.label}</span><b>{row.value}</b></>
      return <div className="ai-finance-row" key={i}>
        {row.to ? <Link to={row.to}>{pair}</Link> : <div>{pair}</div>}
        {row.share !== undefined && <div className="ai-finance-meter" aria-hidden>
          <i style={{ width: row.share * 100 + '%' }} />
        </div>}
      </div>
    })}
    {report.forecast?.map(item => <Scenario key={item.currency} {...item} />)}
  </div>
}

function Scenario({ currency, incoming }: { currency: string; incoming: number }) {
  const [opening, setOpening] = useState('')
  const [payments, setPayments] = useState('')
  const out = cents(payments)
  const closing = cents(opening) + incoming - out
  const valid = out >= 0 && Number.isSafeInteger(closing) && Math.abs(closing) < 2 ** 52
  return <details className="ai-finance-plan">
    <summary>Simular saldo final · {currency}</summary>
    <p>Saldo inicial más cobros previstos menos pagos introducidos. Esta simulación es temporal.</p>
    <div className="ai-finance-controls">
      <label>Saldo inicial <input inputMode="decimal" value={opening} onChange={e => setOpening(e.target.value)} /></label>
      <label>Pagos previstos <input inputMode="decimal" value={payments} onChange={e => setPayments(e.target.value)} /></label>
      <output aria-label="Saldo final simulado">{valid ? formatCurrency(closing / 100, currency) : opening && payments ? 'Revisa los importes.' : 'Introduce ambos importes.'}</output>
    </div>
  </details>
}
