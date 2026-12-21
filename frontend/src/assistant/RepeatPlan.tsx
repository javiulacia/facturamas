import { useState } from 'react'
import { formatCurrency, formatDate } from '../utils'
import { previewDocument } from '../utils/billing'
import type { Chat, Reply } from './conversation'

type Props = { chat: Chat; reply: Extract<Reply, { type: 'repeat' }> }
const units = { hours: 'h', days: 'días', service: 'servicio' }

export default function RepeatPlan({ chat, reply }: Props) {
  const { question, sources } = reply
  const [selected, select] = useState<number>()
  const [hours, setHours] = useState('')
  const [rate, setRate] = useState(0)
  const source = selected === undefined ? undefined : sources[selected]
  if (!source) return <section className="ai-answer">
    <h2>{question}</h2>
    <span className="ai-metric">1 · Elige la factura de origen</span>
    {!sources.length && <p role="status">No hay coincidencias. Comprueba el cliente, el periodo o el número completo.</p>}
    {sources.map((item, index) => <div className="ai-row" key={item.id}>
      <span>{item.client.name} · {item.client.taxId} · {formatDate(item.issueDate)} · {formatCurrency(item.grandTotal!, item.currency)}</span>
      <button className="prefs-btn" onClick={() => select(index)}>Elegir {item.number}</button>
    </div>)}
  </section>

  const billingUnit = source.billingUnit
  const money = (amount: number) => formatCurrency(amount, source.currency)
  const lines = [...source.lines]
  const rates = billingUnit === 'hours' ? lines.filter(line => line.quantity > 0 && line.unitPrice > 0) : []
  const extra = Number(hours.replace(',', '.'))
  const valid = !hours || (/^\d+(?:[.,]\d{1,2})?$/.test(hours) && extra > 0 && extra <= 1e6)
  if (hours && valid) lines.push({ ...rates[rate], quantity: extra })
  const preview = previewDocument(lines, billingUnit === 'service', chat.profile.type === 'company')
  const mismatch = source.profileId !== chat.profile.id || source.currency !== chat.profile.defaultCurrency ||
    !Number.isSafeInteger(Math.round(preview.grandTotal * 100))
  return <section className="ai-answer">
    <h2>{question}</h2>
    <span className="ai-metric">2 · Comprueba las líneas de {source.number} · Sin guardar</span>
    <strong>{source.client.name} · {source.client.taxId}</strong>
    <p>Se usa la ficha actual del cliente. El nuevo documento tendrá número y fechas nuevos. No se copian cobros, notas ni archivos.</p>
    {rates.length > 0 && <div className="ai-actions">
      <label>Horas adicionales (opcional)
        <input type="text" inputMode="decimal" maxLength={10} value={hours} onChange={event => setHours(event.target.value)} />
      </label>
      {hours && <label>Usar concepto y tarifa
        <select value={rate} onChange={event => setRate(Number(event.target.value))}>
          {rates.map((line, i) => <option key={i} value={i}>
            {i + 1}. {line.description} · {money(line.unitPrice)}/h
          </option>)}
        </select>
      </label>}
    </div>}
    {!valid && <p role="alert">Indica horas positivas con hasta dos decimales.</p>}
    {preview.lines.map((line, index) => <div key={index} className="ai-row">
      <span>{index >= source.lines.length && 'Adicional · '}{line.description} · {line.quantity} {units[billingUnit]} × {money(line.unitPrice)}
        {' · IVA '}{line.vat}%{line.withholding ? ' · Retención ' + line.withholding + '%' : ''}</span>
      <b>{money(line.lineTotal)}</b>
    </div>)}
    <strong>Total previsto · {money(preview.grandTotal)}</strong>
    <p>3 · Abre el formulario para revisar las fechas, los importes y los impuestos antes de emitir.</p>
    {mismatch && <p role="alert">Comprueba los importes y el perfil. Repite la consulta antes de continuar.</p>}
    <div className="ai-actions">
      <button className="prefs-btn" onClick={() => { select(undefined); setHours(''); setRate(0) }}>Volver al origen</button>
      <button className="prefs-btn primary" disabled={!valid || mismatch} onClick={() => chat.review('invoices', {
        prompt: question, cliente: source.client.name, sourceTaxId: source.client.taxId,
        concepto: '', horas: null, precioHora: null, vencimientoDias: null,
        repeat: { number: source.number!, billingUnit, lines: preview.lines, currency: source.currency },
      })}>Revisar nueva factura</button>
    </div>
  </section>
}
