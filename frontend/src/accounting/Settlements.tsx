import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, MoneyField, Stat } from './controls'
import { cents, decimal, eur, outstanding, sum, today, type Entry, type Source } from './model'

function Document({ entry }: { entry: Entry }) {
  return <Link to={'/journal/' + entry.id}>{entry.number || 'Asiento ' + entry.seq}</Link>
}

function settlementDocuments(entry: Entry, byId: Map<string, Entry>) {
  return entry.allocations.map(a => {
    const doc = byId.get(a.entryId)
    return doc ? [doc.number || 'Asiento ' + doc.seq, doc.party].filter(Boolean).join(' · ') : ''
  }).filter(Boolean).join(', ')
}

function Unmatch({ entry }: { entry: Entry }) {
  const { busy, submit } = useBooks()
  const [memo, setMemo] = useState<string>()
  if (memo === undefined) return <button type="button" className="ac-link" disabled={busy}
    onClick={() => setMemo('')}>Desvincular</button>
  async function unlink() {
    if (busy || !memo?.trim() || !entry.matched || !entry.bankId) return
    if (!window.confirm('¿Desvincular el movimiento del asiento ' + entry.seq + ' por ' + eur(entry.total) +
      '? El banco volverá a estar pendiente de conciliación. Se conservarán el asiento y sus aplicaciones.')) return
    if (await submit({ kind: 'unmatch', entryId: entry.id, memo: memo.trim() })) setMemo(undefined)
  }
  return <form className="ac-stack" onSubmit={event => { event.preventDefault(); void unlink() }}>
    <label>Motivo de la desvinculación<input required maxLength={240} value={memo}
      disabled={busy} onChange={event => setMemo(event.target.value)} /></label>
    <div className="ac-actions">
      <button className="ac-button" type="submit" disabled={busy || !memo.trim()}>Confirmar desvinculación</button>
      <button className="ac-link" type="button" disabled={busy} onClick={() => setMemo(undefined)}>Cancelar</button>
    </div>
  </form>
}

function LinkedSettlements({ query }: { query: string }) {
  const { data } = useBooks()
  const bank = new Map(data.items.filter(s => s.kind === 'bank').map(s => [s.id, s]))
  const entries = new Map(data.entries.map(e => [e.id, e]))
  const rows = data.entries.filter(e => e.kind === 'settle' && e.matched && e.bankId && !e.reversed)
    .map(e => ({ e, source: bank.get(e.bankId!), docs: settlementDocuments(e, entries) }))
    .filter(({ e, source, docs }) => [e.memo, e.account, e.seq, docs, source?.number, source?.memo]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase())).reverse()
  if (!rows.length) return <Empty>No hay movimientos vinculados a asientos previos para esta búsqueda.</Empty>
  return <div className="ac-table"><table>
    <thead><tr><th>Fecha</th><th>Asiento</th><th>Movimiento bancario</th><th className="ac-num">Neto</th><th /></tr></thead>
    <tbody>{rows.map(({ e, source, docs }) => <tr key={e.id}>
      <td>{formatDate(e.date)}</td>
      <td><Document entry={e} /> · {e.memo}<small>{docs}</small></td>
      <td>{source?.number || 'Banco'} · {e.account}<small>{source?.memo}</small></td>
      <td className="ac-num">{eur(e.total)}</td><td><Unmatch entry={e} /></td>
    </tr>)}</tbody>
  </table></div>
}

export function Settlements() {
  const { data } = useBooks()
  const [query, search] = useState('')
  const [side, choose] = useState<'all' | 'sale' | 'purchase' | 'linked'>('all')
  const rows = data.entries.filter(e => outstanding(e) && (side === 'all' || (side === 'sale') === (e.kind === 'sale'))
    && [e.number, e.party, e.taxId, e.memo].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <div className="ac-row"><div className="ac-tabs">
      <button aria-pressed={side === 'all'} onClick={() => choose('all')}>Pendientes</button>
      <button aria-pressed={side === 'sale'} onClick={() => choose('sale')}>Por cobrar</button>
      <button aria-pressed={side === 'purchase'} onClick={() => choose('purchase')}>Por pagar</button>
      <button aria-pressed={side === 'linked'} onClick={() => choose('linked')}>Vinculados al banco</button>
    </div>
      <input type="search" aria-label="Buscar cobros y pagos" placeholder="Documento o tercero" value={query} onChange={e => search(e.target.value)} />
    </div>
    <p>Si el movimiento ya está en el banco, <Link to="/accounting">concílialo desde la revisión contable</Link> para evitar duplicarlo.</p>
    {side === 'linked' ? <LinkedSettlements query={query} /> :
      !rows.length ? <Empty>No hay saldos pendientes para esta selección.</Empty> :
      <div className="ac-table"><table><thead><tr><th>Fecha</th><th>Documento</th><th>Tercero</th><th className="ac-num">Total</th>
        <th className="ac-num">Pendiente</th><th /></tr></thead>
        <tbody>{rows.map(e => <tr key={e.id}>
          <td>{formatDate(e.date)}</td><td><Document entry={e} />{e.historicPaid && <small>Pago histórico por justificar</small>}</td><td>{e.party}<small>{e.taxId}</small></td>
          <td className="ac-num">{eur(e.total)}</td><td className="ac-num">{eur(e.remaining)}</td>
          <td><Link to={'/settlements/' + e.id}>{e.kind === 'sale' ? 'Cobrar' : 'Pagar'}</Link></td>
        </tr>)}</tbody>
      </table></div>}
  </>
}

export function Settlement({ bank }: { bank?: Source }) {
  const { id } = useParams()
  const { data, submit, change } = useBooks()
  const target = bank ? '/accounting' : '/settlements'
  const selected = !bank && data.entries.find(e => e.id === id && outstanding(e))
  const incoming = bank ? bank.total > 0 : selected && selected.kind === 'sale'
  const matches = bank ? data.entries.filter(e => e.kind === 'settle' && !e.bankId && !e.reversed &&
    e.date === bank.date && e.total === bank.total && e.account.startsWith('572')) : []
  const [operation, setOperation] = useState(matches.length ? 'match' : 'allocate')
  const [entryId, selectEntry] = useState('')
  const direct = !!bank && operation === 'direct'
  const matching = !!bank && operation === 'match'
  const match = matches.find(e => e.id === entryId)
  const [memo, setMemo] = useState(bank?.memo || (incoming ? 'Cobro' : 'Pago') + (selected ? ' ' + selected.number : ''))
  const [date, setDate] = useState(bank?.date || today())
  const [account, setAccount] = useState(data.config!.bank)
  const [other, setOther] = useState('')
  const [fee, commission] = useState('')
  const [amounts, assign] = useState<Record<string, string>>(() => selected ? { [selected.id]: decimal(selected.remaining) } : {})
  if (!bank && !selected) return <Empty>Este documento ya no está pendiente. <Link to={target}>Ver saldos</Link></Empty>
  const rows = data.entries.filter(e => outstanding(e) && (e.kind === 'sale') === incoming)
    .sort((a, b) => Number(b.id === id) - Number(a.id === id))
  const allocations = rows.filter(e => amounts[e.id]?.trim()).map(e => ({ entryId: e.id, amount: cents(amounts[e.id]) }))
  const gross = sum(allocations, a => a.amount)
  const feeCents = cents(fee || '0')
  const net = (incoming ? gross : -gross) - feeCents
  const mismatch = !!bank && net !== bank.total
  const over = rows.some(e => cents(amounts[e.id] || '0') > e.remaining)
  const lost = Object.keys(amounts).some(key => amounts[key] && !rows.some(e => e.id === key))
  const warning = over ? 'El importe supera el saldo pendiente de un documento.' :
    lost ? 'Hay documentos que ya no están pendientes. Vuelve a abrir la operación.' :
    mismatch && gross > 0 ? 'Faltan por conciliar ' + eur(Math.abs(bank!.total - net)) + '. Revisa el reparto y la comisión.' : ''
  function save() {
    if (matching && bank) {
      if (match) void submit({ kind: 'match', bankId: bank.id, entryId: match.id }, target)
      return
    }
    if (bank && direct) {
      void submit({ kind: 'bank', bankId: bank.id, account: other, memo: memo.trim() }, target)
      return
    }
    void submit({ kind: 'settle', date, memo: memo.trim(), account, bankId: bank?.id, fee: feeCents, allocations }, target)
  }
  const byId = new Map(data.entries.map(e => [e.id, e]))
  return <Editor action={matching ? 'Vincular al asiento' : bank ? 'Confirmar conciliación' : incoming ? 'Registrar cobro' : 'Registrar pago'}
    cancel={target} onSubmit={save} warning={direct || matching ? '' : warning}
    disabled={matching ? !match : !direct && (!gross || mismatch || !Number.isSafeInteger(net) || allocations.some(a => a.amount <= 0))}>
    <section className="ac-box">
      {!matching && !direct && rows.some(e => e.historicPaid) && <p className="ac-warning">Hay facturas marcadas como pagadas en el historial.
        Registra el cobro real con su importe y fecha antes de conciliarlas. Evita duplicar el movimiento.</p>}
      {bank && <label>Operación<select value={operation} onChange={e => setOperation(e.target.value)}>
        <option value="match" disabled={!matches.length}>Vincular a un asiento existente ({matches.length})</option>
        <option value="allocate">{incoming ? 'Cobro de clientes' : 'Pago a proveedores'}</option>
        <option value="direct">Otra contrapartida</option>
      </select></label>}
      {matching ? <>
        <p>Selecciona el cobro o pago ya registrado con la misma fecha e importe neto. Solo se añadirá el vínculo bancario.</p>
        {!matches.length ? <Empty>Las coincidencias han cambiado. Revisa la operación.</Empty> :
          matches.map(e => <div className="ac-row" key={e.id}>
            <label className="ac-check"><input type="radio" name="settlement" value={e.id}
              checked={match?.id === e.id} onChange={() => selectEntry(e.id)} />
              <span>{e.memo} · {e.account} · {eur(e.total)}<small>{settlementDocuments(e, byId)}</small></span>
            </label>
            <Document entry={e} />
          </div>)}
      </> : <div className="ac-fields">
        {!bank && <label>Fecha<input type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>}
        <label>Concepto<input required value={memo} maxLength={240} onChange={e => setMemo(e.target.value)} /></label>
        {direct ? <AccountField label="Cuenta de contrapartida" value={other} set={setOther} /> : <>
          <AccountField label="Cuenta de banco o caja" value={account} set={setAccount} prefix="(572|570)[0-9]{0,9}" />
          <MoneyField label="Comisión (€)" optional value={fee} set={commission} />
        </>}
      </div>}
    </section>
    {!direct && !matching && <>
      <h2>{incoming ? 'Aplicar cobro a ventas' : 'Aplicar pago a compras'}</h2>
      {!rows.length ? <Empty>No hay documentos pendientes de este tipo.</Empty> : <div className="ac-table">
        <table><thead><tr><th>Documento</th><th>Fecha</th><th>Tercero</th><th className="ac-num">Pendiente</th>
          <th className="ac-num">Importe (€)</th><th /></tr></thead>
          <tbody>{rows.map(e => <tr key={e.id}>
            <td><Document entry={e} /></td><td>{formatDate(e.date)}</td><td>{e.party}</td><td className="ac-num">{eur(e.remaining)}</td>
            <td className="ac-num"><MoneyField label={'Aplicar a ' + (e.number || e.seq)} value={amounts[e.id] ?? ''} compact optional
              set={value => assign({ ...amounts, [e.id]: value })} /></td>
            <td><button className="ac-link" type="button" onClick={() => {
              change()
              assign({ ...amounts, [e.id]: decimal(e.remaining) })
            }}>Todo</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <div className="ac-stats"><Stat label="Aplicado" value={gross} /><Stat label="Comisión" value={feeCents} />
        <Stat label={incoming ? 'Entrada neta' : 'Salida neta'} value={net} /></div>
    </>}
  </Editor>
}
