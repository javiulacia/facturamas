import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, ChartColumn, ChevronLeft, ChevronRight, FilePlus2, FileText,
  Import, Plus, Table2, UserPlus, BookOpen,
} from 'lucide-react'
import { useRefreshOnChange } from '../workspace/refresh'
import { budgetsAPI, invoicesAPI, invoiceSchedulesAPI } from '../services/api'
import { Budget, Invoice, InvoiceLine, InvoiceSchedule, Profile } from '../types'
import { calculateLineTotal, formatCurrency, formatDate } from '../utils'
import './dashboard-obsidian.css'

interface DashboardPageProps {
  activeProfile: Profile | null
}

interface MonthSummary {
  month: number
  label: string
  invoiced: number
  budgeted: number
  scheduled: number
}

const monthLabels = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function parseDate(value?: string | Date) {
  if (!value || String(value).startsWith('0001-01-01')) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function sameYear(date: Date, year: number) {
  return date.getFullYear() === year
}

function lineTotal(line: InvoiceLine, billingUnit?: InvoiceSchedule['billingUnit']) {
  return calculateLineTotal(
    billingUnit === 'service' ? 1 : line.quantity,
    line.unitPrice,
    line.vat,
    line.withholding
  )
}

function scheduleTotal(schedule: InvoiceSchedule) {
  return schedule.lines.reduce((sum, line) => sum + lineTotal(line, schedule.billingUnit), 0)
}

function advanceScheduleDate(date: Date, frequency: InvoiceSchedule['frequency'], interval: number) {
  const next = new Date(date)
  const safeInterval = interval > 0 ? interval : 1

  if (frequency === 'weekly') {
    next.setDate(next.getDate() + (7 * safeInterval))
    return next
  }

  next.setMonth(next.getMonth() + safeInterval)
  return next
}

const series = [
  { key: 'invoiced', label: 'Facturado', title: 'Facturas emitidas y pagadas', path: '/invoices' },
  { key: 'budgeted', label: 'Presupuestado', title: 'Presupuestos abiertos, enviados o aceptados', path: '/budgets' },
  { key: 'scheduled', label: 'Programado', title: 'Emisiones automáticas previstas hasta fin de año', path: '/invoice-schedules' },
] as const

function total(month: MonthSummary) {
  return month.invoiced + month.budgeted + month.scheduled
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
function ForecastChart({ months, currency }: SummaryProps) {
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
            <span className="overview-month">{month.label}</span>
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
      <button className="overview-link" onClick={showSummary}>Ver resumen anual <ArrowRight /></button>
    </div>
  )
}

export default function DashboardPage({ activeProfile }: DashboardPageProps) {
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [schedules, setSchedules] = useState<InvoiceSchedule[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [showTable, setShowTable] = useState(false)
  const [showSummary, setShowSummary] = useState(false)
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [selectedCurrency, setSelectedCurrency] = useState('')
  const request = useRef(0)

  const loadDashboard = useCallback(async () => {
    const id = ++request.current
    try {
      const [invoicesResponse, budgetsResponse, schedulesResponse] = await Promise.all([
        invoicesAPI.listInvoices(),
        budgetsAPI.listBudgets(),
        invoiceSchedulesAPI.listSchedules(),
      ])
      if (request.current !== id) return
      setInvoices(Array.isArray(invoicesResponse.data) ? invoicesResponse.data : [])
      setBudgets(Array.isArray(budgetsResponse.data) ? budgetsResponse.data : [])
      setSchedules(Array.isArray(schedulesResponse.data) ? schedulesResponse.data : [])
      setStatus('ready')
    } catch {
      if (request.current === id) setStatus('error')
    }
  }, [])

  useRefreshOnChange(loadDashboard)
  useEffect(() => {
    setStatus('loading')
    setSelectedCurrency('')
    setShowSummary(false)
    void loadDashboard()
    return () => { request.current++ }
  }, [activeProfile?.id, loadDashboard])

  const fallbackCurrency = activeProfile?.defaultCurrency || 'EUR'
  const currencies = Array.from(new Set([...invoices, ...budgets, ...schedules].map(item => item.currency || fallbackCurrency)))
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency : currencies[0] || fallbackCurrency

  const dashboard = useMemo(() => {
    const months: MonthSummary[] = monthLabels.map((label, month) => ({
      month, label, invoiced: 0, budgeted: 0, scheduled: 0,
    }))
    const issued = invoices.filter(invoice => {
      const date = parseDate(invoice.issueDate)
      return date && sameYear(date, year) && (invoice.currency || fallbackCurrency) === currency
    })

    issued.forEach(invoice => {
      months[new Date(invoice.issueDate).getMonth()].invoiced += invoice.grandTotal || 0
    })
    budgets.forEach(budget => {
      if ((budget.currency || fallbackCurrency) !== currency || budget.status === 'rejected' || budget.status === 'converted') return
      const budgetDate = parseDate(budget.validUntil) || parseDate(budget.issueDate)
      if (!budgetDate || !sameYear(budgetDate, year)) return
      months[budgetDate.getMonth()].budgeted += budget.grandTotal || 0
    })

    const today = startOfDay(new Date())
    const yearEnd = new Date(year, 11, 31, 23, 59, 59)

    schedules.forEach(schedule => {
      if (!schedule.active || (schedule.currency || fallbackCurrency) !== currency) return
      let date = parseDate(schedule.nextRunDate) || parseDate(schedule.startDate)
      if (!date) return
      const endDate = parseDate(schedule.endDate)
      const amount = scheduleTotal(schedule)
      while (date <= yearEnd) {
        if (endDate && date > endDate) break
        if (date >= today && sameYear(date, year)) months[date.getMonth()].scheduled += amount
        const next = advanceScheduleDate(date, schedule.frequency, schedule.interval)
        if (next <= date) break
        date = next
      }
    })

    return {
      months,
      projection: months.reduce((sum, month) => sum + total(month), 0),
      latest: issued.sort((a, b) => +new Date(b.issueDate) - +new Date(a.issueDate)).slice(0, 5),
    }
  }, [budgets, currency, fallbackCurrency, invoices, schedules, year])

  if (status === 'loading') return <div className="overview-empty" role="status">Cargando resumen…</div>
  if (status === 'error') {
    return <div className="overview" role="alert">
      No se ha podido cargar el resumen. <button className="overview-link" onClick={loadDashboard}>Reintentar</button>
    </div>
  }
  if (!showSummary && !invoices.length && !budgets.length && !schedules.length) {
    return <Welcome showSummary={() => setShowSummary(true)} />
  }

  return (
    <div className="overview">
      <div className="overview-heading">
        <h1>Resumen anual</h1>
        <div className="overview-controls">
          <Link className="overview-link" to="/accounting">Revisión contable <ArrowRight /></Link>
          {currencies.length > 1 && <select aria-label="Moneda" value={currency} onChange={event => setSelectedCurrency(event.target.value)}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select>}
          <div className="overview-switch">
            <button aria-label="Año anterior" disabled={year <= 1900} onClick={() => setYear(year - 1)}><ChevronLeft /></button>
            <span aria-live="polite">{year}</span>
            <button aria-label="Año siguiente" disabled={year >= 2100} onClick={() => setYear(year + 1)}><ChevronRight /></button>
          </div>
          <Link className="overview-create" to="/invoices/new"><Plus />Nueva factura</Link>
        </div>
      </div>

      <div className="overview-stats">
        {series.map(({ key, path, title, label }) => (
          <Link to={path} key={key} title={title}>
            <span><i className={'overview-' + key} />{label}</span>
            <strong>{formatCurrency(dashboard.months.reduce((sum, month) => sum + month[key], 0), currency)}</strong>
          </Link>
        ))}
        <div title="Facturado, presupuestado y programado">
          <span>Proyección anual</span>
          <strong>{formatCurrency(dashboard.projection, currency)}</strong>
        </div>
      </div>

      <section>
        <div className="overview-heading">
          <h2>Previsión mensual</h2>
          <div className="overview-switch">
            <button aria-label="Gráfico mensual" title="Gráfico" aria-pressed={!showTable} onClick={() => setShowTable(false)}><ChartColumn /></button>
            <button aria-label="Tabla mensual" title="Tabla" aria-pressed={showTable} onClick={() => setShowTable(true)}><Table2 /></button>
          </div>
        </div>
        {showTable
          ? <ForecastTable months={dashboard.months} currency={currency} />
          : <ForecastChart months={dashboard.months} currency={currency} />}
      </section>

      <section>
        <div className="overview-heading">
          <h2>Últimas facturas</h2>
          <Link className="overview-link" to="/invoices">Ver todas <ArrowRight /></Link>
        </div>
        {!dashboard.latest.length && <p className="overview-empty">No hay facturas en {currency} para {year}.</p>}
        {dashboard.latest.map(invoice => (
          <Link className="overview-invoice" key={invoice.id} to={'/invoices/' + invoice.id}>
            <span><FileText />{invoice.number}</span>
            <span>{invoice.client.name}</span>
            <span>{formatDate(invoice.issueDate)}</span>
            <span className={invoice.status === 'paid' ? 'paid' : ''}>{invoice.status === 'paid' ? 'Pagada' : 'Emitida'}</span>
            <strong>{formatCurrency(invoice.grandTotal || 0, currency)}</strong>
          </Link>
        ))}
      </section>
    </div>
  )
}
