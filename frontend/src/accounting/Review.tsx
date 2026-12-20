import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileInput, NotebookPen } from 'lucide-react'
import { formatCurrency, formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, Stat } from './controls'
import { eur, isPurchase, outstanding, sum, type Source } from './model'
import { applicableAdvances, canAdvance, isAdvance } from './advances'
import { Purchase, ExpenseLink } from './Purchases'
import { Settlement } from './Settlements'

const kinds = { sale: 'Ventas', expense: 'Gastos', bank: 'Banco' }

const amount = ({ currency, total }: Source) => /^[A-Z]{3}$/.test(currency) ? formatCurrency(total / 100, currency) : '—'
const day = (date: string) => date && Number.isFinite(Date.parse(date)) ? formatDate(date) : '—'

export function Review() {
  const { data: { pending, entries, config } } = useBooks()
  const [kind, filter] = useState('')
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const rows = pending.filter(s => (!kind || kind === s.kind) &&
    [s.number, s.party, s.taxId, s.memo, s.date].join(' ').toLowerCase().includes(term))
  const unpaid = entries.filter(outstanding)
  const advances = entries.filter(e => isAdvance(e) && !e.reversed && !e.appliedBy)
  return <>
    <div className="ac-stats">
      <Stat label="Operaciones pendientes" value={String(pending.length)} />
      <Stat label="Por cobrar" value={sum(unpaid.filter(e => e.kind === 'sale'), e => e.remaining)} to="/settlements" />
      <Stat label="Por pagar" value={sum(unpaid.filter(isPurchase), e => e.remaining)} to="/settlements" />
      <Stat label="Asientos" value={String(entries.length)} to="/journal" />
    </div>
    {config?.auto && <p className="ac-warning">Antes de emitir un anticipo o su factura final,
      desactiva el registro automático de ventas en <Link to="/accounting-setup">Configuración contable</Link>.</p>}
    {!!advances.length && <details className="ac-box">
      <summary>Anticipos de clientes sin aplicar · {advances.length}</summary>
      {advances.map(e => <div key={e.id} className="ac-row">
        <Link to={'/journal/' + e.id}>{e.number} · {e.party} · {eur(e.total)}</Link>
        {e.remaining ? <Link to={'/settlements/' + e.id}>Cobrar · {eur(e.remaining)}</Link> : <span>Cobrado</span>}
      </div>)}
      <p>En la factura final añade una línea negativa con la misma base, tipo y cuota del anticipo. Después vincula ambos documentos desde esta revisión.</p>
    </details>}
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
  const { submit, data } = useBooks()
  const [account, set] = useState('705')
  const candidates = applicableAdvances(data.entries, source)
  const [mode, choose] = useState(candidates.length ? '' : 'ordinary')
  const [advanceId, select] = useState('')
  const advance = mode === 'advance'
  const final = mode === 'final'
  const selected = final && candidates.find(e => e.id === advanceId)
  const warning = (advance || final) && data.config?.auto ? 'Desactiva el registro automático de ventas para gestionar anticipos.' :
    advance && !canAdvance(source) ? 'El anticipo requiere NIF, importe positivo y una única línea sin retención.' :
    final && !candidates.length ? 'Sin anticipos cobrados y disponibles con el mismo NIF, fecha compatible y desglose coincidente.' : ''
  return <Editor action={advance ? 'Contabilizar anticipo' : final ? 'Aplicar anticipo y contabilizar' : 'Contabilizar venta'}
    cancel="/accounting" disabled={!mode || (final && !selected)} warning={warning} onSubmit={() =>
      void submit({ kind: 'sale', sourceId: source.id, account: advance ? '438' : account, advanceId: selected ? selected.id : undefined }, '/accounting')}>
    <div className="ac-stats">
      <Stat label="Base" value={sum(source.taxes ?? [], t => t.base)} />
      <Stat label="IVA repercutido" value={sum(source.taxes ?? [], t => t.vat)} />
      <Stat label="Retención" value={sum(source.taxes ?? [], t => t.withholding)} />
    </div>
    <div className="ac-box">
      <div className="ac-fields">
        <label>Tipo de registro<select required value={mode} onChange={e => choose(e.target.value)}>
          <option value="" disabled>Elige cómo registrar la venta</option>
          <option value="ordinary">Venta ordinaria</option>
          <option value="advance">Anticipo de cliente · 438</option>
          <option value="final">Factura final con anticipo</option>
        </select></label>
        {!advance && <AccountField label="Cuenta de ingresos" value={account} prefix="(700|705)[0-9]{0,9}" set={set} />}
        {final && <label>Anticipo cobrado<select required value={advanceId} onChange={e => select(e.target.value)}>
          <option value="">Selecciona el anticipo</option>{candidates.map(e =>
            <option key={e.id} value={e.id}>{e.number} · {day(e.date)} · {eur(e.total)}</option>)}
        </select></label>}
      </div>
      {advance && <p>La base se registra en 438 y el IVA en 477. Registra el cobro real para poder aplicar el anticipo a la factura final.</p>}
      {final && <p>La factura final debe descontar el anticipo en una línea negativa con la misma base, tipo y cuota de IVA.</p>}
      {selected && <p><Link to={'/journal/' + selected.id}>Ver anticipo {selected.number}</Link>
        {' · '}Base aplicada {eur(selected.taxes[0].base)} · Pendiente de cobro {eur(source.total)}</p>}
      {!mode && <p>Hay un anticipo compatible con una línea negativa de esta factura. Confirma su tratamiento antes de continuar.</p>}
      <p>Para gestionar anticipos, mantén desactivado el registro automático de ventas en <Link to="/accounting-setup">Configuración contable</Link>.</p>
    </div>
  </Editor>
}
