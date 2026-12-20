import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, ExternalLink } from 'lucide-react'
import { formatDate } from '../utils'
import { downloadFile } from '../utils/download'
import { useBooks } from './books'
import { Empty, Stat } from './controls'
import { sum, today } from './model'
import { csv, type Grid } from './reportData'
import { ReportTable } from './Reports'
import { cashDocuments, simulateCashVAT, type CashDetail, type CashSide } from './cashCalculation'

const guidance = 'https://sede.agenciatributaria.gob.es/Sede/iva/regimenes-tributacion-iva/criterio-caja/contenido-regimen.html'
const documentLink = (row: CashDetail) => ({ text: row.doc.number || row.doc.memo, to: '/journal/' + row.doc.id })
const direction = (row: CashDetail) => row.doc.kind === 'sale' ? 'Venta' : 'Compra'

function cashGrid(rows: CashDetail[]): Grid {
  return {
    headings: ['Fecha', 'Documento', 'Tercero', 'Tipo', 'Motivo', 'Cobro o pago', 'Devengado', 'Deducible', 'Saldo', 'IVA pendiente', 'Límite'],
    rows: rows.map(r => [formatDate(r.date), documentLink(r), r.doc.party, direction(r),
      r.movement ? { text: r.reason, to: '/journal/' + r.movement.id } : r.reason,
      r.paid, r.doc.kind === 'sale' ? r.vat : 0, r.doc.kind === 'sale' ? 0 : r.vat,
      r.outstanding, r.pendingVAT, formatDate(r.deadline)]),
  }
}

export function CashVAT() {
  const { data, profile, busy } = useBooks()
  const [dates, setDates] = useState(() => ({ from: today().slice(0, 4) + '-01-01', to: today() }))
  const [side, setSide] = useState<CashSide>('both')
  const [excluded, exclude] = useState<Set<string>>(() => new Set())
  const [error, fail] = useState('')
  const valid = dates.from && dates.to && dates.from <= dates.to
  const report = useMemo(() => simulateCashVAT(data, dates, side, excluded), [data, dates, side, excluded])
  const docs = cashDocuments(data.entries, dates.to, side)
  function toggle(id: string) {
    exclude(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }
  function setVisible(included: boolean) {
    exclude(current => {
      const next = new Set(current)
      for (const doc of docs) {
        if (included) next.delete(doc.id)
        else next.add(doc.id)
      }
      return next
    })
  }
  function save() {
    fail('')
    try {
      const detail = [...report.rows, ...report.pending]
      const grid = cashGrid(detail)
      grid.headings.push('Fecha del documento', 'NIF', 'ID del documento', 'ID del movimiento')
      grid.rows.forEach((row, i) => {
        const { doc, movement } = detail[i]
        row.push(formatDate(doc.date), doc.taxId, doc.id, movement?.id ?? '')
      })
      const name = ['Simulacion-IVA-caja', profile.id, dates.from, dates.to].join('-') + '.csv'
      downloadFile(new Blob([csv(grid)], { type: 'text/csv;charset=utf-8' }), name)
    } catch { fail('No se pudo exportar la simulación. Comprueba los importes.') }
  }

  return <>
    <p>Simulación de IVA en criterio de caja. Elige únicamente las operaciones a las que se aplica.
      Esta vista no modifica asientos, libros ni liquidaciones.</p>
    <div className="ac-row">
      <div className="ac-actions">
        <label>Desde<input type="date" value={dates.from} onChange={e => setDates({ ...dates, from: e.target.value })} /></label>
        <label>Hasta<input type="date" value={dates.to} onChange={e => setDates({ ...dates, to: e.target.value })} /></label>
        <label>Operaciones<select value={side} onChange={e => setSide(e.target.value as CashSide)}>
          <option value="both">Ventas y compras</option>
          <option value="sale">Ventas</option>
          <option value="purchase">Compras</option>
        </select></label>
      </div>
      <button className="ac-button ac-screen" onClick={save} disabled={!valid || busy || !(report.rows.length + report.pending.length)}>
        <Download />Detalle CSV
      </button>
    </div>
    {error && <p role="alert" className="ac-warning">{error}</p>}
    {!valid ? <p role="alert" className="ac-warning">Revisa las fechas de la simulación.</p> : <>
      {docs.length > 0 && <details className="ac-box ac-screen">
        <summary>Documentos incluidos · {docs.filter(doc => !excluded.has(doc.id)).length} de {docs.length}</summary>
        <div className="ac-actions">
          <button className="ac-button" onClick={() => setVisible(true)}>Incluir todos</button>
          <button className="ac-button" onClick={() => setVisible(false)}>Desmarcar todos</button>
        </div>
        {docs.map(doc => <label key={doc.id} className="ac-check">
          <input type="checkbox" checked={!excluded.has(doc.id)} onChange={() => toggle(doc.id)} />
          {formatDate(doc.date)} · {doc.number || doc.memo} · {doc.party}
        </label>)}
      </details>}
      <div className="ac-stats">
        <Stat label="IVA devengado del periodo" value={report.output} />
        <Stat label="IVA deducible del periodo" value={report.input} />
        <Stat label="Por devengar al cierre" value={sum(report.pending.filter(r => r.doc.kind === 'sale'), r => r.pendingVAT)} />
        <Stat label="Por deducir al cierre" value={sum(report.pending.filter(r => r.doc.kind !== 'sale'), r => r.pendingVAT)} />
      </div>
      <p>Se usa la fecha del documento como fecha de operación. La cuota se reparte según los cobros y pagos registrados.
        El saldo de IVA pendiente se incluye el 31 de diciembre del año siguiente.
        Confirma las fechas y las operaciones afectadas en la <a href={guidance} target="_blank" rel="noreferrer">guía de la AEAT <ExternalLink size={13} className="inline" /></a>.</p>
      {report.alerts.length > 0 && <details className="ac-box">
        <summary className="ac-alert">Revisar · {report.alerts.length}</summary>
        {report.alerts.map((a, i) => <p key={i}><Link to={a.to}>{a.text}</Link></p>)}
      </details>}
      <h2>Cobros, pagos y vencimientos del periodo</h2>
      {report.rows.length ? <ReportTable table={cashGrid(report.rows)} /> :
        <Empty>No hay movimientos en el periodo elegido. <Link to="/accounting">Revisar operaciones</Link></Empty>}
      <h2>Saldos pendientes al {formatDate(dates.to)}</h2>
      {!report.pending.length ? <Empty>No hay saldos pendientes para los documentos seleccionados.</Empty> :
        <ReportTable table={{ headings: ['Documento', 'Tercero', 'Tipo', 'Límite', 'Saldo', 'IVA pendiente'],
          rows: report.pending.map(r => [documentLink(r), r.doc.party, direction(r), formatDate(r.deadline), r.outstanding, r.pendingVAT]) }} />}
      <p>Comprueba las asignaciones en <Link to="/settlements">Cobros y pagos</Link> y los movimientos sin conciliar
        en <Link to="/accounting">Revisión contable</Link>.</p>
    </>}
  </>
}
