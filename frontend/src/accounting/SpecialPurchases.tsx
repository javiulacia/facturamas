import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useBooks } from './books'
import { AccountField, Editor, MoneyField, Stat } from './controls'
import { isPurchase, quarter, today, type Special } from './model'
import { initialSpecial, specialAmounts, type SpecialInput } from './specialAmounts'

const modes: Record<Special['mode'], { name: string; note: string }> = {
  reverseCharge: { name: 'Inversión del sujeto pasivo', note: 'El proveedor cobra la base. El asiento registra la autorrepercusión del IVA y la cuota deducible que indiques.' },
  eu: { name: 'Adquisición intracomunitaria', note: 'El proveedor cobra la base. Revisa la identificación fiscal y el justificante de la operación intracomunitaria.' },
  surcharge: { name: 'Recargo de equivalencia', note: 'El coste incluye la base, el IVA y el recargo. Esta operación registra una cuota deducible de cero.' },
  prorata: { name: 'Prorrata provisional', note: 'La cuota deducible se calcula sobre el IVA soportado. Introduce el porcentaje provisional de este perfil.' },
  import: { name: 'IVA de importación · DUA', note: 'Registra solo la liquidación del IVA con un acreedor de la cuenta 410. La adquisición debe haberse contabilizado por separado.' },
  currency: { name: 'Compra en moneda extranjera', note: 'Usa esta opción para una factura sin IVA en origen. El importe en euros se calcula con el cambio que indiques.' },
}

export function SpecialPurchases() {
  const { data, submit } = useBooks()
  const [values, edit] = useState(initialSpecial)
  const [partyId, setParty] = useState('')
  const [date, setDate] = useState(today() < data.config!.start ? data.config!.start : today())
  const [number, setNumber] = useState('')
  const [memo, setMemo] = useState('')
  const [account, setAccount] = useState('')
  const { mode } = values
  const dua = mode === 'import'
  const parties = data.suppliers.filter(p => !dua || p.account.startsWith('410'))
  const selected = parties.find(p => p.id === partyId)
  const normalized = number.trim().toUpperCase()
  const duplicate = !!normalized && !!selected && data.entries.some(e => !e.reversed && isPurchase(e) &&
    e.taxId?.trim().toUpperCase() === selected.taxId.trim().toUpperCase() && e.number?.trim().toUpperCase() === normalized)
  const result = specialAmounts(values)
  const { summary } = result
  const warning = data.closed.includes(quarter(date)) ? 'El trimestre está cerrado.' :
    duplicate ? 'Ya hay un documento con este número y proveedor.' : result.warning
  const ready = !!selected && !!normalized && !!memo.trim() && !!summary?.special.reference &&
    Number.isSafeInteger(summary.tax.deductible) && !!account && !!date
  function field(key: Exclude<keyof SpecialInput, 'mode'>) {
    return (value: string) => edit(prev => ({ ...prev, [key]: value }))
  }
  function switchMode(next: Special['mode']) {
    if (next === 'import' && !selected?.account.startsWith('410')) setParty('')
    edit({ ...initialSpecial, mode: next, reference: values.reference })
  }
  function save() {
    if (!summary || !ready || warning) return
    void submit({ kind: 'purchase', date, number: number.trim(), memo: memo.trim(), account, partyId,
      taxes: [summary.tax], special: summary.special }, '/purchases')
  }
  return <Editor cancel="/purchases" action={dua ? 'Registrar IVA de importación' : 'Registrar compra'}
    disabled={!ready} warning={warning} onSubmit={save}>
    <section className="ac-box">
      <div className="ac-row"><h2>Documento de compra</h2><Link to="/suppliers/new">Nuevo proveedor</Link></div>
      <div className="ac-fields">
        <label>Tipo de operación<select aria-label="Tipo de operación" value={mode} onChange={e => switchMode(e.target.value as Special['mode'])}>
          {Object.entries(modes).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
        </select></label>
        <label>{dua ? 'Acreedor del DUA' : 'Proveedor'}<select required aria-label={dua ? 'Acreedor del DUA' : 'Proveedor'}
          value={partyId} onChange={e => setParty(e.target.value)}>
          <option value="">{dua ? 'Selecciona un acreedor 410' : 'Selecciona un proveedor'}</option>
          {parties.map(p => <option key={p.id} value={p.id}>{p.name} · {p.taxId}</option>)}
        </select></label>
        <label>{dua ? 'Número de DUA' : 'Número de factura'}<input required maxLength={100} value={number} onChange={e => setNumber(e.target.value)} /></label>
        <label>Fecha<input type="date" required min={data.config!.start} value={date} onChange={e => setDate(e.target.value)} /></label>
        <AccountField label="Cuenta de cargo" prefix="([236][0-9]{2,11}|55[0-9]{1,10})" value={account} set={setAccount} />
        <label>Concepto<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
        <label className="ac-wide">Referencia del justificante<input required maxLength={200} value={values.reference}
          placeholder={mode === 'currency' ? 'Fuente y fecha del cambio' : 'Referencia del documento que acredita la operación'}
          onChange={e => field('reference')(e.target.value)} /></label>
      </div>
      <p>{modes[mode].note}</p>
      {dua && !parties.length && <p className="ac-warning">Crea primero un proveedor con una cuenta del grupo 410.</p>}
    </section>
    <section className="ac-box">
      <h2>{mode === 'currency' ? 'Conversión a euros' : 'Desglose del IVA'}</h2>
      <div className="ac-fields">
        {mode === 'currency' ? <>
          <label>Moneda<input required value={values.currency} maxLength={3} pattern="[A-Z]{3}" placeholder="USD"
            onChange={e => field('currency')(e.target.value.toUpperCase())} /></label>
          <label>Importe en moneda de origen<input className="ac-num" required value={values.foreign} inputMode="decimal" maxLength={16}
            pattern="[0-9]+([.,][0-9]{1,2})?" onChange={e => field('foreign')(e.target.value)} /></label>
          <label>Euros por unidad de origen<input className="ac-num" required value={values.exchange} inputMode="decimal" maxLength={21}
            pattern="[0-9]+([.,][0-9]{1,8})?" onChange={e => field('exchange')(e.target.value)} /></label>
        </> : <>
          <MoneyField label={dua ? 'Base aduanera (€)' : 'Base imponible (€)'} value={values.base} set={field('base')} />
          <MoneyField label="Tipo de IVA (%)" value={values.rate} set={field('rate')} />
          {mode === 'surcharge' ? <MoneyField label="Tipo de recargo (%)" value={values.surchargeRate} set={field('surchargeRate')} /> :
            mode === 'prorata' ? <label>Prorrata provisional (%)<input type="number" min={0} max={100} step={1} required
              value={values.percent} onChange={e => field('percent')(e.target.value)} /></label> :
              <MoneyField label="Cuota deducible (€)" value={values.deductible} set={field('deductible')} />}
        </>}
      </div>
    </section>
    <div className="ac-stats" aria-live="polite">
      <Stat label={dua ? 'Base aduanera' : 'Base en euros'} value={summary?.tax.base ?? '—'} />
      {mode !== 'currency' && <>
        <Stat label={mode === 'eu' || mode === 'reverseCharge' ? 'IVA autorrepercutido' : 'Cuota de IVA'} value={summary?.tax.vat ?? '—'} />
        <Stat label="IVA deducible" value={summary?.tax.deductible ?? '—'} />
      </>}
      {mode === 'surcharge' && <Stat label="Recargo" value={summary?.special.surcharge ?? '—'} />}
      <Stat label={dua ? 'A pagar al acreedor' : 'A pagar al proveedor'} value={summary?.total ?? '—'} />
    </div>
  </Editor>
}
