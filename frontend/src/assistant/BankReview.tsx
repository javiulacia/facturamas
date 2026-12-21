import { useCallback, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import LoadError from '../components/LoadError'
import { useRead } from '../hooks/useRead'
import { readReceivables } from './receivables'
import { formatCurrency as money, formatDate } from '../utils'
import { analyzeBank, type BankMovement } from './bankAnalysis'

type Props = { profileId: string; rows: BankMovement[] }

export default function BankReview(props: Props) {
  const [open, setOpen] = useState(false)
  const Chevron = open ? ChevronUp : ChevronDown
  return <section className="rounded-lg bg-white text-sm shadow">
    <button type="button" className="flex w-full items-center gap-2 p-4 text-left font-semibold text-blue-700"
      aria-expanded={open} onClick={() => setOpen(!open)}>
      <ListChecks size={17} /> Revisar conciliación <Chevron className="ml-auto" size={16} />
    </button>
    {open && <Panel key={props.profileId} {...props} />}
  </section>
}

function Panel({ profileId, rows }: Props) {
  const [balances, setBalances] = useState<Awaited<ReturnType<typeof readReceivables>>>()
  const read = useCallback((signal: AbortSignal) => readReceivables(profileId, signal), [profileId])
  const { status, reload } = useRead(read, setBalances)
  const result = useMemo(() => analyzeBank(profileId, rows, balances?.invoices ?? [], balances?.posted), [profileId, rows, balances])
  const { summaries, reviews, excluded, overflow } = result
  return <div className="space-y-4 border-t p-4">
    <p className="text-gray-600">Todos los movimientos del perfil, incluidos los posibles duplicados.
      La revisión es de solo lectura y no marca facturas como cobradas.</p>
    {excluded > 0 && <p className="text-amber-700">Movimientos excluidos por datos inválidos · {excluded}</p>}
    {status === 'ready' && !!balances?.excluded && <p className="text-amber-700">
      Facturas excluidas por saldo sin verificar · {balances.excluded}. Revisa los documentos en Contabilidad.</p>}
    {overflow && <p role="alert" className="text-amber-700">Los totales superan el límite de precisión.</p>}
    {!overflow && summaries.length > 0 && <div className="overflow-x-auto">
      <table className="w-full text-right">
        <thead className="bg-gray-50"><tr><th className="text-left">Moneda</th><th>Entradas</th><th>Salidas</th><th>Neto</th></tr></thead>
        <tbody>{summaries.map(({ currency, income, outflow }) => <tr key={currency}>
          <td className="text-left">{currency}</td>
          <td className="text-emerald-700">{money(income / 100, currency)}</td>
          <td className="text-red-700">{money(outflow / 100, currency)}</td>
          <td className="font-semibold">{money((income - outflow) / 100, currency)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <details className="text-gray-600">
      <summary className="cursor-pointer">Cómo se calculan las sugerencias y los avisos</summary>
      <p className="mt-2">Cada ingreso sin contabilizar se compara con las facturas emitidas hasta esa fecha
        por el mismo saldo pendiente y moneda. Con contabilidad activa se descuentan los cobros registrados.
        Se busca el número completo en la referencia o el concepto y,
        si falta, el nombre o NIF del cliente. Las coincidencias múltiples requieren revisión.</p>
      <p className="mt-2">Se avisa si se repiten cuenta, fecha, moneda, importe, concepto y referencia.
        Un importe es inusual si supera el triple de la mediana de al menos cinco entradas o cinco salidas
        de la misma moneda.</p>
    </details>
    {status === 'failed' ? <LoadError name="la lista de facturas pendientes" retry={reload} />
      : status === 'loading' ? <p role="status">Comprobando facturas pendientes…</p>
        : !reviews.length ? <p>Sin movimientos para revisar.</p> : <Results reviews={reviews} />}
  </div>
}

function Results({ reviews }: { reviews: ReturnType<typeof analyzeBank>['reviews'] }) {
  const [section, setSection] = useState(0)
  const [limit, setLimit] = useState(12)
  const groups = [
    { title: 'Sugerencias', rows: reviews.filter(r => r.candidates.length && !r.conflict) },
    { title: 'Avisos', rows: reviews.filter(r => r.warnings.length) },
    { title: 'Ingresos sin coincidencia', rows: reviews.filter(r => r.cents > 0 && !r.candidates.length) },
  ]
  const { rows } = groups[section]
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">
      {groups.map((group, index) => <button key={group.title} type="button" aria-pressed={section === index}
        className={'rounded-md px-3 py-2 ' + (section === index ? 'bg-blue-50 text-blue-700' : 'hover:bg-gray-50')}
        onClick={() => { setSection(index); setLimit(12) }}>{group.title} · {group.rows.length}</button>)}
    </div>
    {!rows.length ? <p className="text-gray-500">Sin resultados en esta sección.</p> : <ul className="divide-y">
      {rows.slice(0, limit).map(({ movement: row, candidates, cents, warnings }) =>
        <li key={row.id} className="grid gap-3 py-3 md:grid-cols-2">
          <div>
            <p className="flex justify-between gap-3"><span>{formatDate(row.date!)}</span>
              <strong className="tabular-nums">{money(cents / 100, row.currency)}</strong></p>
            <p>{row.description || 'Sin concepto'}</p>
            <p className="text-gray-500">{[row.reference, row.account].filter(Boolean).join(' · ')}</p>
          </div>
          <div>
            {warnings.length > 0 && <p className="text-amber-700">{warnings.join(' · ')}</p>}
            {candidates.map(({ invoice, evidence }) => <p key={invoice.id}>
              <Link className="fm-record text-blue-700" to={'/invoices/' + invoice.id}>{invoice.number}</Link>
              {' · '}{invoice.client.name}
              <span className="block">Pendiente {money(invoice.remainingCents / 100, invoice.currency)}</span>
              <span className="block text-xs text-gray-500">Emisión {formatDate(invoice.issueDate)} · {evidence}</span>
            </p>)}
          </div>
        </li>)}
    </ul>}
    {rows.length > limit && <button className="text-blue-700" type="button" onClick={() => setLimit(limit + 12)}>
      Ver más resultados
    </button>}
  </div>
}
