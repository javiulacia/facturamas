import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, MoneyField, Stat } from './controls'
import { cents, entryNames, eur, isDocument, isPurchase, quarter, sum, today, type Entry } from './model'
import { ExpenseLink } from './Purchases'
import { isAdvance } from './advances'
import { selfAssessed, specialDetail, specialNames } from './reportData'

const blank = { account: '', label: '', debit: '', credit: '' }

export function NewEntry() {
  const { data, submit, change } = useBooks()
  const [memo, setMemo] = useState('')
  const [date, setDate] = useState(today())
  const [rows, setRows] = useState([blank, blank])
  function edit(index: number, patch: Partial<typeof blank>) {
    setRows(rows.map((line, i) => i === index ? { ...line, ...patch } : line))
  }
  const lines = rows.map(r => ({ account: r.account, label: r.label.trim() || memo.trim(),
    debit: cents(r.debit || '0'), credit: cents(r.credit || '0') }))
  const debit = sum(lines, l => l.debit)
  const credit = sum(lines, l => l.credit)
  const ready = debit > 0 && debit === credit && lines.every(l => l.account && ((l.debit > 0) !== (l.credit > 0)))
  const warning = data.closed.includes(quarter(date)) ? 'El trimestre está cerrado.' :
    lines.some(l => l.debit > 0 && l.credit > 0) ? 'Cada apunte debe tener importe solo en el debe o en el haber.' : ''
  return <Editor action="Registrar asiento" cancel="/journal" warning={warning} disabled={!ready}
    onSubmit={() => void submit({ kind: 'manual', date, memo: memo.trim(), lines }, '/journal')}>
    <section className="ac-box ac-fields">
      <label>Fecha contable<input required type="date" min={data.config!.start} value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="ac-wide">Concepto<input required maxLength={240} placeholder="Ej. Apertura del ejercicio" value={memo}
        onChange={e => setMemo(e.target.value)} /></label>
    </section>
    <div className="ac-row"><h2>Apuntes en euros</h2><Link to="/balances/new">Nueva cuenta</Link></div>
    <section className="ac-box">
      {rows.map((row, i) => <div key={i} className="ac-line">
        <AccountField label="Cuenta" value={row.account} set={account => edit(i, { account })} />
        <label>Detalle<input value={row.label} maxLength={200} placeholder={data.accounts[row.account] || memo || 'Opcional'}
          onChange={e => edit(i, { label: e.target.value })} /></label>
        <MoneyField label="Debe" value={row.debit} optional set={debit => edit(i, { debit })} />
        <MoneyField label="Haber" value={row.credit} optional set={credit => edit(i, { credit })} />
        <button type="button" className="ac-icon" aria-label={'Eliminar apunte ' + (i + 1)} disabled={rows.length <= 2}
          onClick={() => { change(); setRows(rows.filter((_, n) => n !== i)) }}><Trash2 /></button>
      </div>)}
      <button type="button" className="ac-link" onClick={() => { change(); setRows([...rows, blank]) }}><Plus />Añadir apunte</button>
    </section>
    <div className="ac-stats" aria-live="polite">
      <Stat label="Debe" value={debit} /><Stat label="Haber" value={credit} /><Stat label="Diferencia" value={debit - credit} />
    </div>
    <p>Usa un único lado en cada apunte. Para incluir un documento en los libros fiscales, regístralo desde <Link to="/accounting">Revisión contable</Link> o <Link to="/purchases/new">Facturas recibidas</Link>.</p>
  </Editor>
}

export function EntryDetails({ purchase = false }: { purchase?: boolean }) {
  const { data } = useBooks()
  const { id } = useParams()
  const entry = data.entries.find(e => e.id === id && (!purchase || isPurchase(e)))
  if (!entry) return <Empty>No se encuentra el asiento en este perfil.</Empty>
  const related = data.entries.filter(e => e.reverses === entry.id || entry.reverses === e.id ||
    entry.allocations.some(a => a.entryId === e.id) || e.allocations.some(a => a.entryId === entry.id))
  const bank = entry.bankId && data.items.find(s => s.kind === 'bank' && s.id === entry.bankId)
  const number = entry.number || entryNames[entry.kind]
  const advance = data.entries.find(e => e.id === entry.advanceId)
  const final = data.entries.find(e => e.id === entry.appliedBy)
  const { special } = entry
  const hasPurchaseTax = isPurchase(entry) || !!special
  return <>
    <section className="ac-box">
      <div className="ac-row"><h2>{number} · {formatDate(entry.date)} · Asiento {entry.seq}</h2>
        {entry.reversed && <span className="ac-alert">Revertido</span>}</div>
      <p>{[entry.party, entry.taxId, entry.memo].filter(Boolean).join(' · ')}</p>
      {isAdvance(entry) && <p>Anticipo de cliente · 438 · {entry.reversed ? 'Revertido' : final ?
        <Link to={'/journal/' + final.id}>Aplicado a {final.number}</Link> :
        entry.remaining > 0 ? 'Pendiente de cobro' : 'Cobrado y pendiente de aplicación'}</p>}
      {advance && <p>{entry.reversed ? 'Aplicación revertida' : 'Anticipo aplicado'} · <Link to={'/journal/' + advance.id}>
        {advance.number} · {eur(advance.total)}</Link></p>}
      {bank && <p>Banco · {bank.number} · {bank.memo} · {eur(bank.total)}</p>}
      <div className="ac-actions ac-screen">
        {entry.kind === 'sale' && entry.sourceId && <Link to={'/invoices/' + entry.sourceId}>Ver factura</Link>}
        {isPurchase(entry) && entry.sourceId && <ExpenseLink id={entry.sourceId} />}
        {purchase && <Link to={'/journal/' + entry.id}>Ver asiento</Link>}
        {isDocument(entry) && !entry.reversed && entry.remaining > 0 &&
          <Link to={'/settlements/' + entry.id}>{entry.kind === 'sale' ? 'Cobrar' : 'Pagar'} · {eur(entry.remaining)}</Link>}
      </div>
    </section>
    {special && <section className="ac-box">
      <h2>{specialNames[special.mode]}</h2>
      <p>{special.reference} · {specialDetail(special)}</p>
      <div className="ac-stats">
        <Stat label={entry.reverses ? 'Reversión del importe' : 'Total del documento'} value={entry.total} />
        {selfAssessed(special) && <Stat label="IVA autorrepercutido" value={sum(entry.taxes, t => t.vat)} />}
        {special.mode === 'surcharge' && <Stat label="Recargo incluido en el coste" value={special.surcharge ?? 0} />}
        <Stat label="IVA deducible" value={sum(entry.taxes, t => t.deductible)} />
      </div>
    </section>}
    {!!entry.taxes.length && <div className="ac-table">
      <table><thead><tr><th>Tipo de IVA</th><th className="ac-num">{special?.mode === 'import' ? 'Base aduanera' : 'Base'}</th><th className="ac-num">Cuota</th>
        {hasPurchaseTax && <th className="ac-num">Deducible</th>}<th className="ac-num">Retención</th></tr></thead>
        <tbody>{entry.taxes.map((t, i) => <tr key={i}><td>{t.rate} %</td><td className="ac-num">{eur(t.base)}</td>
          <td className="ac-num">{eur(t.vat)}</td>{hasPurchaseTax && <td className="ac-num">{eur(t.deductible)}</td>}
          <td className="ac-num">{eur(t.withholding)}</td></tr>)}</tbody>
      </table>
    </div>}
    <div className="ac-table"><table>
      <thead><tr><th>Cuenta</th><th>Detalle</th><th className="ac-num">Debe</th><th className="ac-num">Haber</th></tr></thead>
      <tbody>{entry.lines.map((l, i) => <tr key={i}><td><Link to={'/ledger/' + l.account}>{l.account} · {data.accounts[l.account]}</Link></td>
        <td>{l.label}</td><td className="ac-num">{eur(l.debit)}</td><td className="ac-num">{eur(l.credit)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={2}>Total</th><td className="ac-num">{eur(sum(entry.lines, l => l.debit))}</td>
        <td className="ac-num">{eur(sum(entry.lines, l => l.credit))}</td></tr></tfoot>
    </table></div>
    {!!related.length && <section className="ac-box"><h2>Asientos vinculados</h2>
      {related.map(e => {
        const part = entry.allocations.find(a => a.entryId === e.id) ?? e.allocations.find(a => a.entryId === entry.id)
        return <Link key={e.id} to={'/journal/' + e.id}>N.º {e.seq} · {formatDate(e.date)} · {e.memo}
          {part && ' · ' + eur(part.amount)}{e.reversed && ' · Revertido'}</Link>
      })}
    </section>}
    {!purchase && !entry.reversed && !entry.reverses && !entry.appliedBy &&
      !['result', 'yearClose', 'yearOpen'].includes(entry.kind) && <Reverse entry={entry} />}
  </>
}

function Reverse({ entry }: { entry: Entry }) {
  const { submit, data } = useBooks()
  const [date, setDate] = useState(entry.date)
  const [memo, setMemo] = useState('')
  if (data.closed.includes(entry.period)) return <p>Trimestre cerrado. <Link to="/quarters">Ver cierres</Link></p>
  return <details className="ac-box ac-screen"><summary>Revertir este asiento</summary>
    <Editor action="Confirmar reversión" onSubmit={() => {
      if (window.confirm('Se creará un contraasiento para el asiento ' + entry.seq + '. ¿Continuar?')) {
        void submit({ kind: 'reverse', date, memo: memo.trim(), reverses: entry.id }, '/journal')
      }
    }}>
      <div className="ac-fields">
        <label>Fecha de reversión<input type="date" required min={entry.date} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Motivo<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      </div>
    </Editor>
  </details>
}
