import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, ChartColumn, ChevronLeft, ChevronRight, FilePlus2, FileText,
  Import, Plus, Table2, UserPlus, BookOpen, RefreshCw,
} from 'lucide-react'
import { useRead } from '../hooks/useRead'
import { readDashboard } from '../services/api'
import type { Profile } from '../types'
import { formatCurrency, formatDate } from '../utils'
import { quarter, today } from '../accounting/model'
import { currencyOf, documentDay, forecast, series, total, type MonthSummary } from './dashboardForecast'
import { openBalances, quarterMetrics } from './dashboardMetrics'
import { BalanceStrip, DueList, QuarterCards, type DueFilter } from './DashboardIndicators'
import './dashboard-obsidian.css'

interface DashboardPageProps {
  activeProfile: Profile | null
}

interface SummaryProps {
  months: MonthSummary[]
  currency: string
}

function ForecastTable({ months, currency }: SummaryProps) {
  return (
    <div className="overview-table">
      <table>
        <thead>
          <tr>
            <th>Mes</th>
            {series.map(item => <th key={item.key}>{item.label}</th>)}
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {months.map(month => (
            <tr key={month.label}>
              <th scope="row">{month.label}</th>
              {series.map(({ key }) => <td key={key}>{formatCurrency(month[key], currency)}</td>)}
              <td>{formatCurrency(total(month), currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Keep credits below the zero line even when another series has a positive value.
function ForecastChart({ months, currency, part }: SummaryProps & { part: number }) {
  const values = months.map(month => series.map(({ key }) => month[key]))
  const upper = Math.max(...values.map(row => row.reduce((sum, n) => sum + Math.max(0, n), 0)))
  const lower = Math.min(...values.map(row => row.reduce((sum, n) => sum + Math.min(0, n), 0)))
  const step = (upper - lower) / 4
  if (!step) return <p className="overview-empty">No hay importes para este año.</p>
  const unit = 10 ** Math.floor(Math.log10(step))
  const tick = Math.ceil(step / unit) * unit
  const top = Math.ceil(upper / tick)
  const bottom = Math.floor(lower / tick)
  const range = (top - bottom) * tick
  const axis = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, notation: 'compact' })
  return (
    <div className="overview-chart">
      <div className="overview-axis" aria-hidden="true">
        {Array.from({ length: top - bottom + 1 }, (_, index) => {
          const value = (top - index) * tick
          return <span key={index} data-base={value === 0}>{axis.format(value)}</span>
        })}
      </div>
      <div className="overview-columns">
        {months.map(month => (
          <div className="overview-column" tabIndex={0} key={month.label} role="img"
            aria-label={[month.label, ...series.map(({ key, label }) => label + ' ' + formatCurrency(month[key], currency)), 'Total ' + formatCurrency(total(month), currency)].join(', ')}>
            {top > 0 && (
              <div className="overview-stack" style={{ top: 0, height: top * tick / range * 100 + '%' }}>
                {series.map(({ key }) => month[key] > 0 &&
                  <div key={key} className={'overview-' + key} style={{ height: month[key] / (top * tick) * 100 + '%' }} />)}
              </div>
            )}
            {bottom < 0 && (
              <div className="overview-stack negative" style={{ bottom: 0, height: -bottom * tick / range * 100 + '%' }}>
                {series.map(({ key }) => month[key] < 0 &&
                  <div key={key} className={'overview-' + key} style={{ height: month[key] / (bottom * tick) * 100 + '%' }} />)}
              </div>
            )}
            <span className="overview-month" data-selected={Math.floor(month.month / 3) + 1 === part}>{month.label}</span>
            <div className="overview-tooltip">
              <strong>{month.label} <span>{formatCurrency(total(month), currency)}</span></strong>
              {series.map(({ key, label }) => (
                <div key={key}>{label} <span>{formatCurrency(month[key], currency)}</span></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Welcome({ showSummary }: { showSummary: () => void }) {
  return (
    <div className="overview overview-welcome">
      <h1>Bienvenido a Facturamas</h1>
      <p>Empieza a trabajar con este perfil o recupera tus datos desde una copia de seguridad.</p>
      <div className="overview-start">
        <Link to="/invoices/new"><FilePlus2 />Crear una factura</Link>
        <Link to="/budgets/new"><FileText />Preparar un presupuesto</Link>
        <Link to="/clients/new"><UserPlus />Añadir un cliente</Link>
        <Link to="/accounting"><BookOpen />Abrir contabilidad</Link>
        <Link to="/settings#backups"><Import />Importar una copia de seguridad</Link>
      </div>
      <button className="overview-link" onClick={showSummary}>Ver resumen <ArrowRight /></button>
    </div>
  )
}

type Data = Awaited<ReturnType<typeof readDashboard>>
const quarters = ['Enero – marzo', 'Abril – junio', 'Julio – septiembre', 'Octubre – diciembre']

export default function DashboardPage({ activeProfile }: DashboardPageProps) {
  return activeProfile?.id ? <Overview key={activeProfile.id} profile={activeProfile} /> : null
}

function Overview({ profile }: { profile: Profile }) {
  const [data, setData] = useState<Data>()
  const panel = useRef<HTMLElement>(null)
  const [filter, setFilter] = useState<DueFilter>('all')
  const [showTable, setShowTable] = useState(false)
  const [showSummary, setShowSummary] = useState(false)
  const [day, setDay] = useState(today)
  const [selection, select] = useState('')
  const [selectedCurrency, setSelectedCurrency] = useState('')
  function filterDue(key: DueFilter) {
    setFilter(key)
    panel.current?.scrollIntoView?.({ block: 'nearest' })
  }
  const current = quarter(day)
  const period = selection || current
  const year = Number(period.slice(0, 4))
  const part = Number(period.slice(-1))
  const read = useCallback((signal: AbortSignal) => readDashboard(profile.id!, signal), [profile.id])
  const { status, reload } = useRead(read, setData)
  useEffect(() => {
    const refreshDay = () => setDay(today())
    const timer = window.setInterval(refreshDay, 60_000)
    window.addEventListener('focus', refreshDay)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refreshDay)
    }
  }, [])

  const fallback = currencyOf(profile.defaultCurrency)
  const { currencies, invalidCurrency } = useMemo(() => {
    const codes = new Set<string>()
    if (!data) return { currencies: [], invalidCurrency: false }
    if (data.books?.config) codes.add('EUR')
    for (const list of [data.invoices, data.budgets, data.schedules]) {
      for (const item of list) codes.add(currencyOf(item.currency, fallback))
    }
    for (const row of data.books?.items ?? []) {
      if (row.kind === 'expense') codes.add(currencyOf(row.currency, ''))
    }
    const invalidCurrency = codes.delete('') || !fallback
    return { currencies: [...codes], invalidCurrency }
  }, [data, fallback])
  const defaultCode = data?.books?.config ? 'EUR' : fallback || 'EUR'
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency
    : currencies.includes(defaultCode) ? defaultCode : currencies[0] || defaultCode
  const annual = useMemo(() => data && forecast(data.invoices, data.budgets, data.schedules, year, currency, fallback, day),
    [data, year, currency, fallback, day])
  const metric = useMemo(() => data && quarterMetrics(data.invoices, data.books, period, currency, fallback),
    [data, period, currency, fallback])
  const balance = useMemo(() => data?.books && openBalances(data.invoices, data.books, currency, fallback, day),
    [data, currency, fallback, day])

  if (status === 'failed') return <div className="overview" role="alert">
    No se ha podido cargar el resumen. <button className="overview-link" onClick={reload}>Reintentar</button>
  </div>
  if (!data || !annual || !metric) return <div className="overview-empty" role="status">Cargando resumen…</div>
  const { invoices, budgets, schedules, books } = data
  if (!showSummary && !invoices.length && !budgets.length && !schedules.length && books && !books.config && !books.items.length) {
    return <Welcome showSummary={() => setShowSummary(true)} />
  }

  return (
    <div className="overview" aria-busy={status === 'loading'}>
      <div className="overview-heading overview-header">
        <div>
          <h1>Resumen</h1>
          <p aria-live="polite">{quarters[part - 1]} de {year} · {profile.name}</p>
        </div>
        <div className="overview-controls">
          {period !== current && <button className="overview-link" onClick={() => select('')}>Trimestre actual</button>}
          {currencies.length > 1 && <select aria-label="Moneda" value={currency} onChange={event => setSelectedCurrency(event.target.value)}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select>}
          <div className="overview-switch">
            <button aria-label="Año anterior" disabled={year <= 1900} onClick={() => select((year - 1) + '-Q' + part)}><ChevronLeft /></button>
            <span>{year}</span>
            <button aria-label="Año siguiente" disabled={year >= 2100} onClick={() => select((year + 1) + '-Q' + part)}><ChevronRight /></button>
          </div>
          <div className="overview-switch overview-quarters" role="group" aria-label="Trimestre">
            {quarters.map((name, i) => <button key={name} title={name} aria-pressed={i + 1 === part}
              onClick={() => select(year + '-Q' + (i + 1))}>{i + 1}T</button>)}
          </div>
          <button className="overview-refresh" title="Actualizar resumen" aria-label="Actualizar resumen" disabled={status === 'loading'}
            onClick={() => { setDay(today()); void reload() }}><RefreshCw /></button>
          <Link className="overview-create" to="/invoices/new"><Plus />Nueva factura</Link>
        </div>
      </div>
      {invalidCurrency && <p role="alert" className="overview-alert">
        Revisa los códigos de moneda. Los importes sin una moneda válida quedan fuera del resumen.
      </p>}
      {!books && <p role="alert" className="overview-alert">
        No se han podido leer los libros. Solo se muestran datos de facturación y previsiones.
        <button className="overview-link" onClick={reload}>Reintentar</button>
      </p>}
      <QuarterCards metric={metric} books={books} period={period} currency={currency} />
      {balance && <BalanceStrip balance={balance} currency={currency} filter={filter} choose={filterDue} />}
      <div className={balance ? 'overview-split' : ''}>
        <section className="overview-forecast">
          <div className="overview-heading">
            <h2>Previsión mensual · {year}</h2>
            <div className="overview-switch">
              <button aria-label="Gráfico mensual" title="Gráfico" aria-pressed={!showTable} onClick={() => setShowTable(false)}><ChartColumn /></button>
              <button aria-label="Tabla mensual" title="Tabla" aria-pressed={showTable} onClick={() => setShowTable(true)}><Table2 /></button>
            </div>
          </div>
          <div className="overview-stats">
            {series.map(({ key, path, title, label }) => (
              <Link to={path} key={key} title={title}>
                <span><i className={'overview-' + key} />{label}</span>
                <strong>{formatCurrency(annual.months.reduce((sum, month) => sum + month[key], 0), currency)}</strong>
              </Link>
            ))}
            <div title="Suma de facturas, presupuestos y emisiones programadas">
              <span>Proyección anual</span>
              <strong>{formatCurrency(annual.projection, currency)}</strong>
            </div>
          </div>
          {showTable
            ? <ForecastTable months={annual.months} currency={currency} />
            : <ForecastChart months={annual.months} currency={currency} part={part} />}
        </section>
        {balance && <DueList key={filter + currency} balance={balance} currency={currency} today={day}
          filter={filter} panel={panel} reset={() => setFilter('all')} />}
      </div>
      <section>
        <div className="overview-heading">
          <h2>Últimas facturas · {year}</h2>
          <Link className="overview-link" to="/invoices">Ver todas <ArrowRight /></Link>
        </div>
        {!annual.latest.length && <p className="overview-empty">No hay facturas en {currency} para {year}.</p>}
        {annual.latest.map(invoice => (
          <Link className="overview-invoice" key={invoice.id} to={'/invoices/' + invoice.id}>
            <span><FileText />{invoice.number}</span>
            <span>{invoice.client.name}</span>
            <span>{formatDate(documentDay(invoice.issueDate))}</span>
            <span className={invoice.status === 'paid' ? 'paid' : ''}>{invoice.status === 'paid' ? 'Pagada' : 'Emitida'}</span>
            <strong>{formatCurrency(invoice.grandTotal || 0, currency)}</strong>
          </Link>
        ))}
      </section>
    </div>
  )
}
