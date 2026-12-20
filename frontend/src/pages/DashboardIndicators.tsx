import { useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, ChartNoAxesCombined, Clock3, FileText, ListChecks, ReceiptEuro, Scale, Wallet } from 'lucide-react'
import { formatCurrency, formatDate } from '../utils'
import type { Snapshot } from '../accounting/model'
import type { openBalances, quarterMetrics } from './dashboardMetrics'

type Balance = ReturnType<typeof openBalances>
export type DueFilter = 'overdue' | 'soon' | 'all'
type Metrics = ReturnType<typeof quarterMetrics>

function count(n: number, singular = 'factura', plural = 'facturas') {
  return n + ' ' + (n === 1 ? singular : plural)
}

const money = (amount: number | null, currency: string) =>
  amount !== null && Number.isSafeInteger(amount) ? formatCurrency(amount / 100, currency) : '—'

function Card({ title, icon: Icon, to, amount, caption, rows, tone }: {
  title: string; icon: typeof FileText; to: string; amount: string; caption: string
  rows: [string, string][]; tone?: 'blue' | 'positive' | 'negative'
}) {
  return <Link className="overview-card" to={to}>
    <h2><Icon />{title}<ArrowUpRight /></h2>
    <strong data-tone={tone}>{amount}</strong>
    <span>{caption}</span>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </Link>
}

export function QuarterCards({ metric, books, period, currency }: {
  metric: Metrics; books: Snapshot | null; period: string; currency: string
}) {
  const { sales, ledger, expenses } = metric
  const fmt = (n: number | null) => money(n, currency)
  const vatPath = '/quarters/' + period
  const status = ledger?.closed ? 'Cerrado' : ledger?.settled ? 'Liquidación registrada'
    : ledger?.partialStart || ledger?.pending ? 'Parcial' : 'Provisional'
  const difference = ledger?.manual ? 'Revisión manual' : ledger?.differs ? 'Revisar el Mayor'
    : ledger?.empty ? 'Sin contabilizar' : 'Diferencia de cuotas · ' + status
  return <>
    <div className="overview-cards">
      <Card title="Facturado sin IVA" icon={FileText} to="/invoices" amount={fmt(sales.base)}
        caption={count(sales.count) + (sales.count === 1 ? ' emitida' : ' emitidas')}
        rows={[['Retenciones', fmt(sales.withholding)], ['Total facturas', fmt(sales.total)]]} />
      {ledger ? <>
        <Card title="Resultado contable" icon={ChartNoAxesCombined} to="/annual-reports"
          amount={fmt(ledger.empty ? null : ledger.result)}
          tone={ledger.empty || !ledger.result ? undefined : ledger.result > 0 ? 'positive' : 'negative'}
          caption={ledger.empty ? 'Sin contabilizar' : 'Ingresos menos gastos'}
          rows={[['Ingresos', fmt(ledger.empty ? null : ledger.income)], ['Gastos', fmt(ledger.empty ? null : ledger.expense)]]} />
        <Card title="IVA del trimestre" icon={ReceiptEuro} to={vatPath} amount={fmt(ledger.difference)} tone="blue"
          caption={difference} rows={[['Devengado', fmt(ledger.empty ? null : ledger.output)], ['Deducible', fmt(ledger.empty ? null : ledger.input)]]} />
      </> : <>
        <Card title="Gastos registrados" icon={Wallet} to="/expenses" amount={fmt(books ? expenses.total : null)}
          caption={books ? 'Importe de los justificantes' : 'Datos no disponibles'}
          rows={[['Gastos', books ? String(expenses.count) : '—'], ['Excluidos por errores', books ? String(expenses.invalid) : '—']]} />
        <Card title="IVA del trimestre" icon={ReceiptEuro} to="/invoices" amount={fmt(sales.vat)} tone="blue"
          caption="IVA de las facturas emitidas" rows={[['Deducible', 'Sin calcular'], ['Diferencia de cuotas', '—']]} />
      </>}
    </div>
    {books && <div className="overview-notes">
      {ledger ? <>
        {!!ledger.pending && <Link className="overview-alert" to="/accounting">
          {count(ledger.pending, 'operación por revisar', 'operaciones por revisar')} · Importes contables parciales <ArrowRight />
        </Link>}
        {ledger.partialStart && <span>Libros desde el {formatDate(ledger.partialStart)}.</span>}
        {ledger.differs && <Link className="overview-alert" to={vatPath}>El IVA de los libros difiere del Mayor. Revisar <ArrowRight /></Link>}
        {ledger.manual && <Link className="overview-alert" to={vatPath}>Cuotas por devengo. El perfil requiere revisión manual del IVA. <ArrowRight /></Link>}
        {ledger.assessed !== 0 && <span>El devengado incluye {fmt(ledger.assessed)} de IVA autorrepercutido.</span>}
        {!ledger.manual && !ledger.differs && !ledger.empty && <span>IVA según los libros, antes de compensaciones y ajustes.</span>}
      </> : !books.config ? <span>IVA solo de ventas. Para ver el deducible y el resultado, <Link to="/accounting-setup">configura la contabilidad</Link>.</span>
        : <span>{currency !== 'EUR' ? 'Los libros contables están en EUR. Los importes en ' + currency + ' se muestran sin conversión.'
          : 'El trimestre es anterior al inicio de los libros. Se muestran solo documentos.'}</span>}
    </div>}
  </>
}

export function BalanceStrip({ balance, currency, filter, choose }: {
  balance: Balance; currency: string; filter: DueFilter; choose: (key: DueFilter) => void
}) {
  const { ledger, overdue, soon, payable, historic } = balance
  const link = ledger ? '/settlements' : '/invoices'
  const items = [
    { label: 'Por cobrar', value: money(balance.total, currency), detail: count(balance.receivables.length), icon: ArrowDownLeft, link },
    { label: 'Vencido', value: money(overdue.total, currency), detail: count(overdue.count), icon: Clock3, key: 'overdue' as const },
    { label: 'Próximos 7 días', value: money(soon.total, currency), detail: count(soon.count), icon: Clock3, key: 'soon' as const },
    ...(ledger ? [
      { label: 'Por pagar', value: money(payable.total, currency), detail: count(payable.count, 'documento', 'documentos'), icon: ArrowUpRight, link },
      { label: 'Por revisar', value: String(balance.pending), detail: 'Todo el perfil', icon: ListChecks, link: '/accounting' },
    ] : []),
  ]
  return <section className="overview-balances">
    <div className="overview-heading">
      <h2>Saldos pendientes</h2>
      <span>{ledger ? 'Documentos contabilizados' : 'Según estado de factura'} · Todos los periodos</span>
    </div>
    <div className="overview-strip">
      {items.map(({ label, value, detail, icon: Icon, link, key }) => {
        const content = <>
          <span><Icon />{label}</span>
          <strong data-tone={key === 'overdue' && overdue.count ? 'late' : undefined}>{value}</strong>
          <small>{detail}</small>
        </>
        return key ? <button key={key} aria-pressed={filter === key} onClick={() => choose(filter === key ? 'all' : key)}>
          {content}
        </button> : <Link key={label} to={link}>{content}</Link>
      })}
    </div>
    {!!historic && <Link className="overview-alert" to="/settlements">
      {count(historic, 'pago histórico por justificar excluido', 'pagos históricos por justificar excluidos')} de los saldos <ArrowRight />
    </Link>}
  </section>
}

export function DueList({ balance, currency, today, filter, reset, panel }: {
  balance: Balance; currency: string; today: string; filter: DueFilter; reset: () => void; panel: RefObject<HTMLElement>
}) {
  const [expanded, expand] = useState(false)
  const rows = filter === 'all' ? balance.receivables : balance[filter].rows
  const titles = { all: 'Vencimientos de cobro', overdue: 'Cobros vencidos', soon: 'Próximos 7 días' }
  return <section className="overview-due" ref={panel}>
    <div className="overview-heading">
      <h2 aria-live="polite">{titles[filter]}</h2>
      {filter === 'all' ? <Link className="overview-link" to={balance.ledger ? '/settlements' : '/invoices'}>
        {balance.ledger ? 'Cobros y pagos' : 'Facturas'} <ArrowRight />
      </Link> : <button className="overview-link" onClick={reset}>Quitar filtro</button>}
    </div>
    {!rows.length && <div className="overview-clear"><Scale />
      {filter === 'overdue' ? 'Sin cobros vencidos' : filter === 'soon' ? 'Sin vencimientos en estos días' : 'Sin cobros pendientes'}
    </div>}
    {rows.slice(0, expanded ? rows.length : 5).map(row => {
      const late = !!row.due && row.due < today
      const label = !row.due ? 'Sin fecha' : late ? 'Venció el ' + formatDate(row.due)
        : row.due === today ? 'Vence hoy' : formatDate(row.due)
      return <Link key={row.id} className="overview-due-row" to={row.to}>
        <span title={row.name}>{row.name}</span><strong>{money(row.amount, currency)}</strong>
        <small>{row.number}</small><small data-tone={late ? 'late' : undefined}>{label}</small>
      </Link>
    })}
    {rows.length > 5 && <button className="overview-link overview-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {expanded ? 'Mostrar menos' : 'Ver los ' + rows.length + ' cobros'}
    </button>}
  </section>
}
