import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { AccountField, Editor, Empty, MoneyField, Stat } from './controls'
import { cents, entryNames, eur, quarter, sum, today, type Asset, type Entry, type Snapshot } from './model'
import { depreciation, inventoryBalance, monthEnd } from './assetMath'

const assetsPath = '/fixed-assets'
const closed = (data: Snapshot, date: string) => date && data.closed.includes(quarter(date))
  ? 'El trimestre de ' + formatDate(date) + ' está cerrado.' : ''
const defaultDate = (data: Snapshot) => data.config!.start > today() ? data.config!.start : today()
const assetPath = (a: Asset) => assetsPath + '/' + a.id

function EntryLink({ entry }: { entry: Entry }) {
  return <Link to={'/journal/' + entry.id}>Asiento {entry.seq}</Link>
}

export function Assets() {
  const { data } = useBooks()
  const [query, search] = useState('')
  const assets = data.assets ?? []
  const active = assets.filter(a => !a.disposed)
  const visible = assets.filter(a => (a.name + ' ' + a.account).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <div className="ac-row">
      <input type="search" aria-label="Buscar activo" placeholder="Nombre o cuenta" value={query} onChange={e => search(e.target.value)} />
      <Link to="/fixed-assets/new" className="ac-button primary"><Plus />Nuevo activo</Link>
    </div>
    <div className="ac-stats">
      <Stat label="Coste en uso" value={sum(active, a => a.cost)} />
      <Stat label="Amortización acumulada" value={sum(active, a => a.depreciated)} />
      <Stat label="Valor contable en uso" value={sum(active, a => a.cost - a.depreciated)} />
    </div>
    {!visible.length ? <Empty>{query ? 'Sin resultados.' : 'Añade la ficha de un activo cuya adquisición ya figure en el Diario.'}</Empty> :
      <div className="ac-table"><table>
        <thead><tr><th>Activo</th><th>Puesta en uso</th><th>Última amortización</th>
          <th className="ac-num">Coste</th><th className="ac-num">Amortizado</th><th className="ac-num">Valor neto</th></tr></thead>
        <tbody>{visible.map(a => <tr key={a.id}>
          <td><Link to={assetPath(a)}>{a.name}</Link><small>{a.account}</small></td>
          <td>{formatDate(a.start)}<small>{a.months} meses</small></td>
          <td>{a.lastDate ? formatDate(a.lastDate) : '—'}</td>
          <td className="ac-num">{eur(a.cost)}</td><td className="ac-num">{eur(a.depreciated)}</td>
          <td className="ac-num">{a.disposed ? 'Baja · ' + formatDate(a.disposed) : eur(a.cost - a.depreciated)}</td>
        </tr>)}</tbody>
      </table></div>}
  </>
}

export function NewAsset() {
  const { data, submit } = useBooks()
  const [memo, setMemo] = useState('')
  const [account, setAccount] = useState('')
  const [date, setDate] = useState(defaultDate(data))
  const [cost, setCost] = useState('')
  const [residual, setResidual] = useState('0')
  const [months, setMonths] = useState('')
  const base = cents(cost) - cents(residual)
  const warning = closed(data, date) || (cost && base <= 0 ? 'El valor residual debe ser inferior al coste.' : '')
  return <Editor action="Crear ficha de activo" cancel={assetsPath} warning={warning}
    disabled={!(base > 0) || !memo.trim() || !Number.isInteger(Number(months)) || Number(months) < 1}
    onSubmit={() => void submit({ kind: 'asset', date, memo: memo.trim(), account, amount: cents(cost),
      residual: cents(residual), months: Number(months) }, assetsPath)}>
    <section className="ac-box">
      <h2>Datos del inmovilizado material</h2>
      <p>La ficha sirve para calcular la amortización. Registra la adquisición una sola vez en <Link to="/purchases">Facturas recibidas</Link> o en el <Link to="/journal">Diario</Link>.</p>
      <div className="ac-fields">
        <label className="ac-wide">Nombre del activo<input required value={memo} maxLength={180} onChange={e => setMemo(e.target.value)} /></label>
        <AccountField label="Cuenta de inmovilizado (21)" prefix="21[0-9]{1,10}" value={account} set={setAccount} />
        <label>Puesta en uso<input type="date" required min={data.config!.start} value={date} onChange={e => setDate(e.target.value)} /></label>
        <MoneyField label="Coste de adquisición (€)" value={cost} set={setCost} />
        <MoneyField label="Valor residual (€)" value={residual} set={setResidual} />
        <label>Vida útil en meses<input required type="number" min="1" step="1" value={months} onChange={e => setMonths(e.target.value)} /></label>
      </div>
      <p>Base amortizable · {eur(base)}. El cálculo lineal incluye el mes de puesta en uso.</p>
    </section>
  </Editor>
}

export function AssetDetail() {
  const { data } = useBooks()
  const { id } = useParams()
  const { pathname } = useLocation()
  const a = data.assets?.find(row => row.id === id)
  if (!a) return <Empty>No se encuentra el activo en este perfil.</Empty>
  if (!a.disposed && pathname.endsWith('/depreciate')) return <Depreciate asset={a} />
  if (!a.disposed && pathname.endsWith('/dispose')) return <Dispose asset={a} />
  const history = data.entries.filter(e => e.assetId === id)
  return <>
    <section className="ac-box">
      <div className="ac-row"><h2>{a.name}</h2><Link to={assetsPath}>Inmovilizado</Link></div>
      <p>Cuenta <Link to={'/ledger/' + a.account}>{a.account}</Link> · En uso desde {formatDate(a.start)} · Vida útil de {a.months} meses · Residual de {eur(a.residual)}</p>
      {a.disposed ? <p>Baja sin contraprestación el {formatDate(a.disposed)}.</p> :
        <div className="ac-actions ac-screen">
          {a.depreciated < a.cost - a.residual && <Link className="ac-button primary" to={assetPath(a) + '/depreciate'}>Amortizar</Link>}
          <Link className="ac-button" to={assetPath(a) + '/dispose'}>Dar de baja</Link>
        </div>}
    </section>
    <div className="ac-stats"><Stat label="Coste" value={a.cost} /><Stat label="Amortización contable" value={a.depreciated} />
      <Stat label="Amortización fiscal" value={a.fiscal} /><Stat label="Valor en libros" value={a.disposed ? 0 : a.cost - a.depreciated} /></div>
    {!history.length ? <Empty>Este activo aún no tiene movimientos.</Empty> : <div className="ac-table"><table>
      <thead><tr><th>Fecha</th><th>Movimiento</th><th className="ac-num">Contable</th><th className="ac-num">Fiscal</th><th>Diario</th></tr></thead>
      <tbody>{history.map(e => <tr key={e.id}>
        <td>{formatDate(e.date)}</td><td>{entryNames[e.kind]}{e.reversed && ' · Revertido'}<small>{e.memo}</small></td>
        <td className="ac-num">{eur(e.total)}</td><td className="ac-num">{eur(e.fiscal ?? 0)}</td><td><EntryLink entry={e} /></td>
      </tr>)}</tbody>
    </table></div>}
  </>
}

function Depreciate({ asset }: { asset: Asset }) {
  const { data, submit } = useBooks()
  const [month, setMonth] = useState([today(), asset.start, asset.lastDate].sort()[2].slice(0, 7))
  const [fiscal, setFiscal] = useState('')
  const date = monthEnd(month)
  const amount = depreciation(asset, month)
  const warning = closed(data, date) || (date && !amount ? 'No queda amortización contable pendiente en ese mes.' :
    cents(fiscal) > asset.cost - asset.fiscal ? 'La amortización fiscal acumulada supera el coste del activo.' : '')
  return <Editor action="Registrar amortización" cancel={assetPath(asset)} warning={warning}
    disabled={!date || !amount || !(cents(fiscal) >= 0)}
    onSubmit={() => void submit({ kind: 'depreciate', assetId: asset.id, date, fiscal: cents(fiscal) }, assetPath(asset))}>
    <section className="ac-box">
      <h2>{asset.name}</h2>
      <p>El importe contable incluye los meses pendientes hasta el último día del mes seleccionado. Indica el importe fiscal de ese mismo periodo, incluso si es cero.</p>
      <div className="ac-fields">
        <label>Amortizar hasta<input type="month" required min={(asset.lastDate || asset.start).slice(0, 7)} value={month} onChange={e => setMonth(e.target.value)} /></label>
        <MoneyField label="Amortización fiscal del periodo (€)" value={fiscal} set={setFiscal} />
      </div>
    </section>
    <div className="ac-stats" aria-live="polite">
      <Stat label="Fecha del asiento" value={date ? formatDate(date) : '—'} /><Stat label="Debe 681 · Haber 281" value={amount} />
      <Stat label="Valor neto posterior" value={asset.cost - asset.depreciated - amount} />
    </div>
  </Editor>
}

function Dispose({ asset }: { asset: Asset }) {
  const { data, submit } = useBooks()
  const min = asset.lastDate || asset.start
  const [date, setDate] = useState(today() < min ? min : today())
  const [memo, setMemo] = useState('')
  return <Editor action="Confirmar baja sin contraprestación" cancel={assetPath(asset)} disabled={!memo.trim()}
    warning={closed(data, date)} onSubmit={() => void submit({ kind: 'dispose', assetId: asset.id, date, memo: memo.trim() }, assetPath(asset))}>
    <section className="ac-box"><h2>{asset.name}</h2>
      <p>Usa esta baja solo si no existe contraprestación. Comprueba antes la amortización pendiente. El valor contable de {eur(asset.cost - asset.depreciated)} se llevará a la cuenta 671.</p>
      <div className="ac-fields">
        <label>Fecha de baja<input required type="date" min={min} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label className="ac-wide">Motivo de la baja<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      </div>
    </section>
  </Editor>
}

export function Inventory() {
  const { data } = useBooks()
  const entries = data.entries.filter(e => e.kind === 'inventory').reverse()
  const codes = Object.keys(data.accounts).filter(a => /^(300|310|320)/.test(a)).sort()
  return <>
    <div className="ac-row"><h2>Saldos a {formatDate(today())}</h2>
      <Link className="ac-button primary" to="/inventory/new"><Plus />Ajustar existencias</Link></div>
    <div className="ac-stats">{codes.map(code => <Stat key={code} label={code + ' · ' + data.accounts[code]}
      value={inventoryBalance(data.entries, code, today())} to={'/ledger/' + code} />)}</div>
    <h2>Ajustes por inventario</h2>
    {!entries.length ? <Empty>Aún no hay ajustes de existencias.</Empty> : <div className="ac-table"><table>
      <thead><tr><th>Fecha</th><th>Cuenta</th><th>Concepto</th><th className="ac-num">Variación</th><th>Diario</th></tr></thead>
      <tbody>{entries.map(e => <tr key={e.id}><td>{formatDate(e.date)}</td><td>{e.account}</td>
        <td>{e.memo}{e.reversed && <small>Revertido</small>}</td><td className="ac-num">{eur(e.total)}</td><td><EntryLink entry={e} /></td>
      </tr>)}</tbody>
    </table></div>}
  </>
}

export function AdjustInventory() {
  const { data, submit } = useBooks()
  const [account, setAccount] = useState('300')
  const [date, setDate] = useState(defaultDate(data))
  const [memo, setMemo] = useState('')
  const [stock, setStock] = useState('')
  const amount = cents(stock)
  const balance = inventoryBalance(data.entries, account, date)
  const conflict = data.entries.some(e => e.kind === 'inventory' && !e.reversed && e.account === account && e.date >= date)
  const warning = closed(data, date) || (conflict ? 'Ya hay un ajuste en esta fecha o en una posterior para la cuenta seleccionada.' :
    amount === balance ? 'El saldo ya coincide con el inventario.' : '')
  return <Editor action="Contabilizar variación" cancel="/inventory" warning={warning} disabled={!(amount >= 0)}
    onSubmit={() => void submit({ kind: 'inventory', date, account, amount, memo: memo.trim() }, '/inventory')}>
    <section className="ac-box"><h2>Valor del inventario al cierre</h2>
      <p>Introduce el valor total de las existencias en la fecha del recuento. El asiento recogerá la diferencia respecto al saldo contable.</p>
      <div className="ac-fields">
        <label>Fecha del recuento<input type="date" required min={data.config!.start} value={date} onChange={e => setDate(e.target.value)} /></label>
        <AccountField label="Cuenta (300, 310 o 320)" prefix="(300|310|320)[0-9]{0,9}" value={account} set={setAccount} />
        <MoneyField label="Valor final (€)" value={stock} set={setStock} />
        <label className="ac-wide">Concepto (opcional)<input maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      </div>
    </section>
    <div className="ac-stats" aria-live="polite"><Stat label="Saldo anterior" value={balance} />
      <Stat label="Variación" value={amount - balance} /><Stat label="Valor final" value={amount} /></div>
  </Editor>
}

export function Deferrals() {
  const { data } = useBooks()
  const rows = data.entries.filter(e => e.kind === 'defer').sort((a,b) => (a.endDate ?? '').localeCompare(b.endDate ?? ''))
  const pending = rows.filter(e => !e.reversed && !e.released)
  const releases = new Map(data.entries.filter(e => e.kind === 'release' && !e.reversed).map(e => [e.sourceId,e]))
  return <>
    <div className="ac-row"><h2>Gastos e ingresos anticipados</h2>
      <Link to="/deferrals/new" className="ac-button primary"><Plus />Nueva periodificación</Link></div>
    <div className="ac-stats">
      <Stat label="Gastos pendientes · 480" value={sum(pending.filter(e => e.account.startsWith('6')), e => e.total)} />
      <Stat label="Ingresos pendientes · 485" value={sum(pending.filter(e => e.account.startsWith('7')), e => e.total)} />
    </div>
    {!rows.length ? <Empty>Todavía no hay periodificaciones.</Empty> : <div className="ac-table"><table>
      <thead><tr><th>Fecha</th><th>Concepto</th><th>Cuenta</th><th className="ac-num">Importe</th><th>Aplicación</th><th>Estado</th></tr></thead>
      <tbody>{rows.map(e => <tr key={e.id}>
        <td>{formatDate(e.date)}</td><td>{e.memo}<small><EntryLink entry={e} /></small></td><td>{e.account}</td>
        <td className="ac-num">{eur(e.total)}</td><td>{e.endDate && formatDate(e.endDate)}</td>
        <td>{e.reversed ? 'Revertida' : e.released ? <Link to={'/journal/' + releases.get(e.id)?.id}>Aplicada</Link> :
          <Link to={'/deferrals/' + e.id}>Aplicar</Link>}</td>
      </tr>)}</tbody>
    </table></div>}
  </>
}

export function NewDeferral() {
  const { data, submit } = useBooks()
  const [date, setDate] = useState(defaultDate(data))
  const [endDate, setEnd] = useState('')
  const [account, setAccount] = useState('')
  const [memo, setMemo] = useState('')
  const [value, setValue] = useState('')
  const amount = cents(value)
  const warning = closed(data, date) || closed(data, endDate) ||
    (endDate && endDate <= date ? 'La aplicación debe ser posterior al asiento inicial.' : '')
  return <Editor action="Registrar periodificación" cancel="/deferrals" disabled={!(amount > 0) || !memo.trim()} warning={warning}
    onSubmit={() => void submit({ kind: 'defer', date, account, amount, endDate, memo: memo.trim() }, '/deferrals')}>
    <section className="ac-box"><h2>Importe que corresponde a un periodo posterior</h2>
      <p>Se traspasará a la cuenta 480 para gastos o 485 para ingresos. Cuando corresponda, confirma la aplicación íntegra desde Periodificaciones.</p>
      <div className="ac-fields">
        <label>Fecha inicial<input type="date" required min={data.config!.start} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Fecha de aplicación<input type="date" required min={date} value={endDate} onChange={e => setEnd(e.target.value)} /></label>
        <AccountField label="Cuenta de gasto o ingreso" prefix="[67][0-9]{2,11}" value={account} set={setAccount} />
        <MoneyField label="Importe a diferir (€)" value={value} set={setValue} />
        <label className="ac-wide">Concepto<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      </div>
    </section>
  </Editor>
}

export function ApplyDeferral() {
  const { data, submit } = useBooks()
  const { id } = useParams()
  const e = data.entries.find(row => row.id === id && row.kind === 'defer' && !row.reversed && !row.released)
  if (!e?.endDate) return <Empty>No hay una periodificación pendiente con esta referencia.</Empty>
  const date = e.endDate
  return <Editor action="Confirmar aplicación" cancel="/deferrals" warning={closed(data, date)}
    onSubmit={() => void submit({ kind: 'release', sourceId: e.id, date }, '/deferrals')}>
    <section className="ac-box"><h2>{e.memo}</h2><p><EntryLink entry={e} /> · {formatDate(e.date)}</p>
      <p>Se aplicará el importe íntegro de {eur(e.total)} a la cuenta {e.account} el {formatDate(date)}.</p>
    </section>
  </Editor>
}
