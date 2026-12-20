import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileInput, NotebookPen } from 'lucide-react'
import { formatCurrency, formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, Stat } from './controls'
import { isPurchase, outstanding, sum, type Source } from './model'
import { Purchase, ExpenseLink } from './Purchases'
import { Settlement } from './Settlements'

const kinds = { sale: 'Ventas', expense: 'Gastos', bank: 'Banco' }

const amount = ({ currency, total }: Source) => /^[A-Z]{3}$/.test(currency) ? formatCurrency(total / 100, currency) : '—'
const day = (date: string) => date && Number.isFinite(Date.parse(date)) ? formatDate(date) : '—'

export function Review() {
  const { data: { pending, entries } } = useBooks()
  const [kind, filter] = useState('')
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const rows = pending.filter(s => (!kind || kind === s.kind) &&
    [s.number, s.party, s.taxId, s.memo, s.date].join(' ').toLowerCase().includes(term))
  const unpaid = entries.filter(outstanding)
  return <>
    <div className="ac-stats">
      <Stat label="Operaciones pendientes" value={String(pending.length)} />
      <Stat label="Por cobrar" value={sum(unpaid.filter(e => e.kind === 'sale'), e => e.remaining)} to="/settlements" />
      <Stat label="Por pagar" value={sum(unpaid.filter(isPurchase), e => e.remaining)} to="/settlements" />
      <Stat label="Asientos" value={String(entries.length)} to="/journal" />
    </div>
    <div className="ac-row"><h2 className="ac-grow">Pendientes de revisión</h2>
      <Link to="/purchases/new" className="ac-button"><FileInput />Nueva recibida</Link>
      <Link to="/journal/new" className="ac-button primary"><NotebookPen />Nuevo asiento</Link>
    </div>
    <div className="ac-row">
      <div className="ac-tabs">
        <button aria-pressed={!kind} onClick={() => filter('')}>Todas</button>
        {Object.entries(kinds).map(([id, name]) => <button key={id} aria-pressed={kind === id}
          onClick={() => filter(id)}>{name} · {pending.filter(s => s.kind === id).length}</button>)}
      </div>
      <input type="search" aria-label="Buscar pendientes" placeholder="Número, tercero o concepto" value={query} onChange={e => search(e.target.value)} />
    </div>
    {!rows.length ? <Empty>{pending.length ? 'Sin coincidencias para este filtro.' : 'No hay operaciones pendientes de revisión.'}</Empty> :
      <div className="ac-table"><table>
        <thead><tr><th>Fecha</th><th>Origen</th><th>Documento o concepto</th><th>Estado</th><th className="ac-num">Importe</th><th /></tr></thead>
        <tbody>{rows.map(s => <tr key={s.kind + s.id}>
          <td>{day(s.date)}</td><td>{kinds[s.kind]}</td>
          <td>{[s.number, s.party].filter(Boolean).join(' · ') || s.memo}<small>{s.taxId}</small></td>
          <td>{s.issue ? <span className="ac-alert">{s.issue}</span> : s.kind === 'bank' ? 'Por conciliar' : 'Sin asiento'}</td>
          <td className="ac-num">{amount(s)}</td>
          <td><Link to={'/accounting/' + s.id}>{s.kind === 'bank' ? 'Conciliar' : 'Revisar'}</Link></td>
        </tr>)}</tbody>
      </table></div>}
  </>
}

export function SourceReview() {
  const { data } = useBooks()
  const { id } = useParams()
  const source = data.pending.find(s => s.id === id)
  if (!source) return <Empty>Esta operación ya no está pendiente. <Link to="/accounting">Volver a revisión</Link></Empty>
  const { kind, date, number, memo, party, taxId, issue, paid, currency } = source
  return <>
    <div className="ac-box">
      <div className="ac-row"><h2>{number || kinds[kind]} · {day(date)}</h2>
        <strong>{amount(source)}</strong></div>
      <p>{[party, taxId, memo].filter(Boolean).join(' · ')}</p>
      {paid && <p>El documento original figura como pagado. Tras contabilizarlo, justifica el cobro real en Cobros y pagos o concílialo con el banco.</p>}
      <div className="ac-actions">
        <Link to={kind === 'sale' ? '/invoices/' + id : kind === 'bank' ? '/bank-movements' : '/expenses'}>
          {kind === 'sale' ? 'Ver factura' : kind === 'bank' ? 'Abrir banco' : 'Abrir gastos'}
        </Link>
        {kind === 'expense' && <ExpenseLink id={source.id} />}
      </div>
      {issue && <p className="ac-warning" role="alert">{issue}</p>}
    </div>
    {issue ? <Empty>Revisa el documento original antes de continuar.</Empty> : currency !== 'EUR' ? <Empty>Solo se admiten operaciones en euros.</Empty> :
      kind === 'sale' ? <Sale source={source} /> : kind === 'expense' ? <Purchase source={source} /> : <Settlement bank={source} />}
  </>
}

function Sale({ source }: { source: Source }) {
  const { submit } = useBooks()
  const [account, set] = useState('705')
  return <Editor action="Contabilizar venta" cancel="/accounting" onSubmit={() =>
    void submit({ kind: 'sale', sourceId: source.id, account }, '/accounting')}>
    <div className="ac-stats">
      <Stat label="Base" value={sum(source.taxes ?? [], t => t.base)} />
      <Stat label="IVA repercutido" value={sum(source.taxes ?? [], t => t.vat)} />
      <Stat label="Retención" value={sum(source.taxes ?? [], t => t.withholding)} />
    </div>
    <div className="ac-box ac-fields">
      <AccountField label="Cuenta de ingresos" value={account} prefix="(700|705)[0-9]{0,9}" set={set} />
    </div>
  </Editor>
}
