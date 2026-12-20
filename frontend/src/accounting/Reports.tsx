import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Download, FileSpreadsheet, Plus, Printer } from 'lucide-react'
import { apiClient } from '../services/api'
import { FILE_TIMEOUT } from '../constants'
import { downloadFile } from '../utils/download'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { Empty, Stat } from './controls'
import { eur, sum, today } from './model'
import { accountLink, balances, csv, fiscalYear, inRange, journalGrid, link, manualVAT,
  specialDetail, specialNames, taxes, type Dates, type Grid } from './reportData'

export function Export({ dates, table, title, workbook = true }: { dates: Dates; table?: Grid; title: string; workbook?: boolean }) {
  const { profile, busy } = useBooks()
  const [loading, setLoading] = useState(false)
  const [error, fail] = useState('')
  const suffix = '-' + (profile.taxId || profile.name).replace(/[^\w-]/g, '_') + '-' + dates.from + '-' + dates.to
  const disabled = loading || busy
  async function xlsx() {
    setLoading(true)
    fail('')
    try {
      const result = await apiClient.get<Blob>('/accounting/export', {
        headers: { 'X-Profile-Id': profile.id }, params: dates, responseType: 'blob', timeout: FILE_TIMEOUT,
      })
      downloadFile(result.data, 'Libros' + suffix + '.xlsx')
    } catch { fail('No se pudieron descargar los libros. Actualiza el periodo y vuelve a intentarlo.') }
    finally { setLoading(false) }
  }
  function save() {
    if (!table) return
    fail('')
    try { downloadFile(new Blob([csv(table)], { type: 'text/csv;charset=utf-8' }), title + suffix + '.csv') }
    catch { fail('No se pudo exportar la tabla. Revisa los importes.') }
  }
  return <div className="ac-actions ac-screen">
    {table && <button className="ac-button" type="button" disabled={disabled || !table.rows.length}
      onClick={save}><Download />CSV de la vista</button>}
    <button className="ac-button" type="button" disabled={disabled}
      onClick={() => window.print()}><Printer />Imprimir o guardar PDF</button>
    {workbook && <button className="ac-button" type="button" disabled={disabled}
      onClick={xlsx}><FileSpreadsheet />{loading ? 'Preparando…' : 'Libros XLSX'}</button>}
    {error && <span role="alert" className="ac-alert">{error}</span>}
  </div>
}

export function ReportTable({ table }: { table: Grid }) {
  if (!table.rows.length) return <Empty>No hay movimientos en este periodo.</Empty>
  return <div className="ac-table">
    <table><thead><tr>{table.headings.map((label, i) => <th key={label}
      className={typeof table.rows[0][i] === 'number' ? 'ac-num' : ''}>{label}</th>)}</tr></thead>
      <tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) =>
        <td key={j} className={typeof cell === 'number' ? 'ac-num' : ''}>
          {typeof cell === 'object' ? <Link to={cell.to}>{cell.text}</Link> : typeof cell === 'number' ? eur(cell) : cell}
        </td>)}</tr>)}</tbody>
    </table>
  </div>
}

type Mode = 'journal' | 'balances' | 'ledger' | 'registers'
export function Reports({ mode }: { mode: Mode }) {
  const { data } = useBooks()
  const { id } = useParams()
  const [dates, set] = useState(() => fiscalYear(data.config!.yearStart, today()))
  const valid = dates.from && dates.to && dates.from <= dates.to
  return <>
    <div className="ac-row ac-screen">
      <div className="ac-actions">
        <label>Desde<input type="date" value={dates.from} onChange={e => set({ ...dates, from: e.target.value })} /></label>
        <label>Hasta<input type="date" value={dates.to} onChange={e => set({ ...dates, to: e.target.value })} /></label>
        <button className="ac-button" onClick={() => set(fiscalYear(data.config!.yearStart, today()))}>Ejercicio actual</button>
      </div>
      {mode === 'journal' && <Link className="ac-button primary" to="/journal/new"><Plus />Nuevo asiento</Link>}
      {mode === 'balances' && <Link className="ac-button primary" to="/balances/new"><Plus />Nueva cuenta</Link>}
    </div>
    {!valid ? <p className="ac-warning" role="alert">Revisa las fechas del informe.</p> : <>
      <p className="ac-print">Del {formatDate(dates.from)} al {formatDate(dates.to)} · Importes en euros</p>
      {mode === 'registers' ? <Registers dates={dates} /> : <Ledger dates={dates} mode={mode} initial={id} />}
    </>}
  </>
}

function Ledger({ dates, mode, initial }: { dates: Dates; mode: Mode; initial?: string }) {
  const { data } = useBooks()
  const accounts = balances(data, dates)
  const [selected, select] = useState(initial ?? '')
  const [all, showAll] = useState(false)
  const account = mode === 'ledger' ? selected || accounts.find(a => a.debit || a.credit)?.code || accounts[0]?.code : ''
  const active = accounts.find(row => row.code === account)
  const rows = accounts.filter(a => mode === 'ledger' ? a.code === account : all || a.opening || a.debit || a.credit)
  const debit = sum(rows, r => r.debit)
  const credit = sum(rows, r => r.credit)
  const title = mode === 'ledger' ? 'Mayor ' + account : mode === 'journal' ? 'Diario' : 'Sumas y saldos'
  const table: Grid = mode === 'balances' ? {
    headings: ['Cuenta', 'Denominación', 'Inicial', 'Debe', 'Haber', 'S. deudor', 'S. acreedor'],
    rows: rows.map(row => [accountLink(row.code), row.name, row.opening, row.debit, row.credit,
      Math.max(row.ending, 0), Math.max(-row.ending, 0)]),
  } : journalGrid(data.entries.filter(e => inRange(e.date, dates)), account, active?.opening)
  return <>
    {mode === 'ledger' && <label className="ac-screen">Cuenta del Mayor
      <select value={account} onChange={e => select(e.target.value)}>
        {accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
      </select>
    </label>}
    {mode === 'balances' && <label className="ac-check ac-screen"><input type="checkbox" checked={all}
      onChange={e => showAll(e.target.checked)} />Incluir cuentas sin movimientos</label>}
    {mode === 'ledger' && !active ? <Empty>La cuenta no existe en este perfil.</Empty> : <>
      {active && <h2>{active.code} · {active.name}</h2>}
      <div className="ac-stats">
        {active && <Stat label="Saldo inicial" value={active.opening} />}
        <Stat label="Debe" value={debit} /><Stat label="Haber" value={credit} />
        {active ? <Stat label="Saldo final" value={active.ending} /> : mode === 'balances' ? <>
          <Stat label="Saldo deudor" value={sum(rows, a => Math.max(0, a.ending))} />
          <Stat label="Saldo acreedor" value={sum(rows, a => Math.max(0, -a.ending))} />
        </> : <Stat label="Diferencia" value={debit - credit} />}
      </div>
      <Export title={title} table={table} dates={dates} />
      <ReportTable table={table} />
    </>}
  </>
}

function Registers({ dates }: { dates: Dates }) {
  const { data } = useBooks()
  const [selected, select] = useState('Expedidas')
  const { sales, purchases, input, output, assessed } = taxes(data, dates)
  const sale = selected === 'Expedidas'
  const source = sale ? sales : purchases
  const hasSpecial = !sale && purchases.some(t => !!t.entry.special)
  const hasAdvance = sale && sales.some(t => !!t.advance)
  const extra = hasSpecial ? ['Operación', 'Referencia', 'Autorrepercutido', 'Recargo', 'Detalle'] : hasAdvance ? ['Operación'] : []
  const withheld = data.entries.filter(e => inRange(e.date, dates)).flatMap(e =>
    e.lines.filter(l => /^(473|4751)/.test(l.account)).map(l => ({ entry: e, ...l })))
  const table: Grid = selected === 'Retenciones' ? {
    headings: ['Fecha', 'Asiento', 'Cuenta', 'Concepto', 'Soportada', 'Practicada'],
    rows: withheld.map(l => [formatDate(l.entry.date), link(l.entry), accountLink(l.account), l.entry.memo,
      l.account.startsWith('473') ? l.debit - l.credit : 0, l.account.startsWith('4751') ? l.credit - l.debit : 0]),
  } : {
    headings: ['Fecha', 'Asiento', 'Documento', 'Tercero', 'NIF', 'Base', 'Tipo', 'IVA', ...sale ? [] : ['Deducible'], 'Retención', ...extra],
    rows: source.map(t => [formatDate(t.entry.date), link(t.entry), t.entry.number || t.entry.memo, t.entry.party,
      t.entry.taxId, t.base, t.rate.toLocaleString('es-ES') + ' %', t.vat, ...sale ? [] : [t.deductible], t.withholding,
      ...hasSpecial ? [t.entry.special ? specialNames[t.entry.special.mode] : 'Ordinaria', t.entry.special?.reference ?? '',
        t.assessed, t.surcharge, t.entry.special ? specialDetail(t.entry.special) : ''] :
        hasAdvance ? [(t.entry.reverses ? 'Reversión · ' : '') + (t.advance || 'Venta')] : []]),
  }
  return <>
    {manualVAT(data) && <p className="ac-warning">IVA sujeto a revisión manual. Los libros muestran las cuotas registradas.
      {' '}<Link to="/cash-vat">Simular criterio de caja</Link></p>}
    <div className="ac-stats">
      <Stat label="IVA devengado" value={output} /><Stat label="IVA deducible" value={input} />
      {assessed !== 0 && <Stat label="Del devengado, autorrepercutido" value={assessed} />}
      <Stat label="Diferencia de cuotas" value={output - input} />
    </div>
    <div className="ac-tabs ac-screen">{['Expedidas', 'Recibidas y gastos', 'Retenciones'].map(name =>
      <button key={name} onClick={() => select(name)} aria-pressed={selected === name}>{name}</button>)}</div>
    <h2 className="ac-print">{selected}</h2>
    {hasAdvance && <p>Los anticipos incluyen IVA. La base queda en la cuenta 438 hasta su aplicación en la factura final.</p>}
    <p>{selected === 'Retenciones' ? 'Movimientos de las cuentas 473 y 4751. Comprueba los importes aplicados en cobros y pagos.'
      : 'Una fila por desglose de impuesto. La retención del documento puede estar pendiente de cobro o pago.'}</p>
    <Export title={selected} table={table} dates={dates} />
    <ReportTable table={table} />
  </>
}
