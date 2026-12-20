import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { apiClient } from '../services/api'
import { downloadFile } from '../utils/download'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, MoneyField, Stat } from './controls'
import { cents, decimal, eur, isPurchase, sum, today, type Source, type Tax } from './model'
import { specialNames } from './reportData'

export function ExpenseLink({ id }: { id: string }) {
  const { profile } = useBooks()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState(false)
  async function download() {
    setBusy(true)
    fail(false)
    try {
      const result = await apiClient.get<Blob>('/expenses/' + encodeURIComponent(id) + '/pdf', {
        headers: { 'X-Profile-Id': profile.id }, params: { profileId: profile.id }, responseType: 'blob',
      })
      downloadFile(result.data, 'Justificante-' + id + '.pdf')
    } catch { fail(true) } finally { setBusy(false) }
  }
  return <><button disabled={busy} type="button" className="ac-link" onClick={download}>Consultar justificante</button>
    {error && <span role="alert">No se encontró un PDF disponible para este gasto.</span>}</>
}

export function Suppliers() {
  const { data: { suppliers, entries } } = useBooks()
  const [query, search] = useState('')
  const visible = suppliers.filter(s => [s.name, s.taxId, s.account].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const unpaid = new Map<string, number>()
  entries.forEach(e => {
    if (isPurchase(e) && !e.reversed) unpaid.set(e.partyId, (unpaid.get(e.partyId) ?? 0) + e.remaining)
  })
  return <>
    <div className="ac-row"><input type="search" aria-label="Buscar proveedores" placeholder="Nombre, NIF o cuenta" value={query} onChange={e => search(e.target.value)} />
      <Link to="/suppliers/new" className="ac-button primary"><Plus />Nuevo proveedor</Link>
    </div>
    {!visible.length ? <Empty>{query ? 'Sin coincidencias.' : 'Añade un proveedor para registrar facturas recibidas.'}</Empty> :
      <div className="ac-table"><table><thead><tr><th>Proveedor</th><th>NIF</th><th>Cuenta</th><th className="ac-num">Por pagar</th></tr></thead>
        <tbody>{visible.map(s => <tr key={s.id}><td>{s.name}</td><td>{s.taxId}</td>
          <td><Link to={'/ledger/' + s.account}>{s.account}</Link></td><td className="ac-num">{eur(unpaid.get(s.id) ?? 0)}</td></tr>)}</tbody>
      </table></div>}
  </>
}

export function NewSupplier() {
  const { submit, data } = useBooks()
  const [name, setName] = useState('')
  const [taxId, setTax] = useState('')
  const [account, setAccount] = useState('410')
  const duplicate = data.suppliers.find(s => s.taxId.toUpperCase() === taxId.trim().toUpperCase())
  return <Editor action="Guardar proveedor" cancel="/suppliers" warning={duplicate ? 'Este NIF ya corresponde a ' + duplicate.name + '.' : ''}
    onSubmit={() => void submit({ kind: 'supplier', supplier: { name: name.trim(), taxId: taxId.trim().toUpperCase(), account } }, '/suppliers')}>
    <section className="ac-box"><h2>Datos del proveedor</h2>
      <div className="ac-fields">
        <label>Nombre o razón social<input name="name" required maxLength={180} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>NIF<input name="taxId" required maxLength={40} value={taxId} onChange={e => setTax(e.target.value)} /></label>
        <AccountField label="Cuenta de proveedor o acreedor" value={account} set={setAccount} prefix="(400|410)[0-9]{0,9}" />
      </div>
      <p>Usa una cuenta del grupo 400 o 410. Se guardará en este perfil.</p>
    </section>
  </Editor>
}

export function Purchases() {
  const { data } = useBooks()
  const [query, search] = useState('')
  const visible = data.entries.filter(e => isPurchase(e) && [e.number, e.party, e.taxId, e.memo, e.special?.reference,
    e.special && specialNames[e.special.mode]].join(' ').toLowerCase().includes(query.trim().toLowerCase())).reverse()
  return <>
    <div className="ac-row">
      <input type="search" aria-label="Buscar recibidas" placeholder="Proveedor, NIF o número" value={query} onChange={e => search(e.target.value)} />
      <div className="ac-actions"><Link to="/suppliers">Proveedores</Link>
        <Link className="ac-button" to="/special-purchase">Compra especial</Link>
        <Link className="ac-button primary" to="/purchases/new"><Plus />Nueva factura recibida</Link></div>
    </div>
    <p>Incluye los gastos contabilizados. Si ya guardaste un gasto, <Link to="/accounting">revísalo desde pendientes</Link> para evitar duplicarlo.</p>
    {!visible.length ? <Empty>{query ? 'Sin resultados.' : 'Todavía no hay compras en el Diario.'}</Empty> :
      <div className="ac-table"><table><thead><tr><th>Fecha</th><th>Documento</th><th>Proveedor</th>
        <th className="ac-num">Total</th><th className="ac-num">Pendiente</th><th /></tr></thead>
        <tbody>{visible.map(e => <tr key={e.id}><td>{formatDate(e.date)}</td>
          <td><Link to={'/purchases/' + e.id}>{e.number || 'Gasto · ' + e.seq}</Link><small>{e.memo}</small>
            {e.special && <small>{specialNames[e.special.mode]} · {e.special.reference}</small>}</td>
          <td>{e.party}<small>{e.taxId}</small></td><td className="ac-num">{eur(e.total)}</td>
          <td className="ac-num">{e.reversed ? 'Revertida' : eur(e.remaining)}</td>
          <td>{!e.reversed && e.remaining > 0 && <Link to={'/settlements/' + e.id}>Pagar</Link>}</td></tr>)}</tbody>
      </table></div>}
  </>
}

type TaxEdit = Record<keyof Tax, string>
const draftTax = (t?: Tax): TaxEdit => ({
  base: t ? decimal(t.base) : '', vat: t ? decimal(t.vat) : '', rate: t ? String(Number(t.rate.toFixed(2))).replace('.', ',') : '21',
  withholding: t?.withholding ? decimal(t.withholding) : '', deductible: t?.deductible ? decimal(t.deductible) : '',
})
const taxValues = (row: TaxEdit): Tax => ({
  base: cents(row.base), vat: cents(row.vat), rate: cents(row.rate) / 100, withholding: cents(row.withholding || '0'), deductible: cents(row.deductible || '0'),
})

export function Purchase({ source }: { source?: Source }) {
  const { data, submit, change } = useBooks()
  const [received, toggle] = useState(!source || !!source.number)
  const [partyId, setParty] = useState(() => data.suppliers.find(s => source?.taxId && source.taxId.toUpperCase() === s.taxId.toUpperCase())?.id ?? '')
  const [date, setDate] = useState(source?.date || today())
  const [number, setNumber] = useState(source?.number || '')
  const [memo, setMemo] = useState(source?.memo || '')
  const [account, setAccount] = useState('629')
  const [rows, setRows] = useState<TaxEdit[]>(() => source?.taxes?.length ? source.taxes.map(draftTax) : [draftTax()])
  const taxes = rows.map(taxValues)
  const total = sum(taxes, line => line.base + line.vat - line.withholding)
  const duplicate = received && !!number.trim() && data.entries.some(e => !e.reversed && isPurchase(e) && e.partyId === partyId &&
    e.number?.toUpperCase() === number.trim().toUpperCase())
  const warning = duplicate ? 'Ya hay un documento con este número y proveedor.' :
    taxes.some(t => t.deductible > t.vat) ? 'La cuota deducible supera el IVA soportado.' :
    source && Number.isFinite(total) && source.total !== total ? 'El total debe coincidir con el gasto de origen.' : ''
  function update(i: number, key: keyof TaxEdit, value: string) {
    const next = { ...rows[i], [key]: value }
    if (key === 'rate' || key === 'base') {
      const product = cents(next.base) * cents(next.rate)
      next.vat = Number.isSafeInteger(product) ? decimal(Math.round(product / 10000)) : ''
    }
    setRows(rows.map((row, index) => i === index ? next : row))
  }
  function save() {
    if (source && !received) {
      void submit({ kind: 'expense', sourceId: source.id, partyId: partyId || undefined, account, taxes }, '/accounting')
    } else {
      void submit({ kind: 'purchase', sourceId: source?.id, number: number.trim(), memo: memo.trim(), date, account, partyId, taxes },
        source ? '/accounting' : '/purchases')
    }
  }
  return <Editor cancel={source ? '/accounting' : '/purchases'} action={received ? 'Registrar factura' : 'Contabilizar gasto'}
    onSubmit={save} warning={warning} disabled={!Number.isSafeInteger(total) || total <= 0}>
    <section className="ac-box">
      <div className="ac-row">
        {source ? <label className="ac-check"><input type="checkbox" checked={received}
          onChange={e => toggle(e.target.checked)} />Registrar este gasto como factura recibida</label> : <h2>Documento de compra</h2>}
        <Link to="/suppliers/new">Nuevo proveedor</Link>
      </div>
      <div className="ac-fields">
        <label>Proveedor{!received && ' (opcional)'}<select required={received} value={partyId} onChange={e => setParty(e.target.value)}>
          <option value="">Selecciona un proveedor</option>{data.suppliers.map(p =>
            <option key={p.id} value={p.id}>{p.name} · {p.taxId}</option>)}
        </select></label>
        {received && <label>Número de factura<input required maxLength={100} value={number} onChange={e => setNumber(e.target.value)} /></label>}
        <label>Fecha<input type="date" disabled={!!source} required value={date} onChange={e => setDate(e.target.value)} /></label>
        <AccountField label="Cuenta de gasto" value={account} set={setAccount} />
        {received && <label className="ac-wide">Concepto<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>}
      </div>
    </section>
    <section className="ac-box">
      <div className="ac-row"><h2>Desglose en euros</h2>
        <button type="button" className="ac-link" onClick={() => { change(); setRows([...rows, draftTax()]) }}><Plus />Añadir línea</button></div>
      <p>Revisa cada cuota. Dejar «Deducible» vacío equivale a cero.</p>
      {rows.map((row, i) => <div key={i} className="ac-tax">
        <MoneyField label="Base" value={row.base} set={v => update(i, 'base', v)} />
        <MoneyField label="IVA (%)" value={row.rate} set={v => update(i, 'rate', v)} />
        <MoneyField label="Cuota IVA" value={row.vat} set={v => update(i, 'vat', v)} />
        <MoneyField label="Deducible" optional value={row.deductible} set={v => update(i, 'deductible', v)} />
        <MoneyField label="Retención" optional value={row.withholding} set={v => update(i, 'withholding', v)} />
        <button type="button" className="ac-icon" disabled={rows.length === 1} aria-label={'Eliminar línea ' + (i + 1)}
          onClick={() => { change(); setRows(rows.filter((_, n) => n !== i)) }}><Trash2 /></button>
      </div>)}
    </section>
    <div className="ac-stats">
      <Stat label="Base" value={sum(taxes, t => t.base)} /><Stat label="IVA soportado" value={sum(taxes, t => t.vat)} />
      <Stat label="Retención" value={sum(taxes, t => t.withholding)} /><Stat label="Total a pagar" value={total} />
    </div>
  </Editor>
}
