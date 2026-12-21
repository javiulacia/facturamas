import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { invoicesAPI } from '../services/api'
import { formatCurrency as money, formatDate } from '../utils'
import { downloadFile } from '../utils/download'
import { singleCustomer, type ReportAnswer } from './domain/sales'

export default function Result({ answer }: { answer: ReportAnswer }) {
  const { question, filters, data, query, metric } = answer
  const { items, totals, ranking } = data
  const requested = question.toLowerCase().match(/\b(\d{1,2}|cinco|diez) (?:mejores|principales) clientes\b/)?.[1]
    ?? question.toLowerCase().match(/\btop\s+(\d{1,2})\b/)?.[1]
  const [limit, setLimit] = useState(query.accion === 'ranking' && requested
    ? requested === 'cinco' ? 5 : requested === 'diez' ? 10 : Number(requested) || 5 : 5)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const customer = singleCustomer(items)
  const ranked = new Map<string, typeof ranking>()
  if (query.accion === 'ranking') {
    for (const row of ranking) {
      if (!ranked.has(row.currency)) ranked.set(row.currency, [])
      ranked.get(row.currency)!.push(row)
    }
  }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function download() {
    if (!customer || busy) return
    setBusy(true)
    fail('')
    try {
      const result = await invoicesAPI.downloadZip(items.map(item => item.id), customer.name, customer.taxId,
        answer.reference.resolved.profileId)
      if (result.data.type !== 'application/zip' || !result.data.size) throw Error()
      if (mounted.current) downloadFile(result.data, decodeURIComponent(result.headers['x-archive-name'] || 'facturas.zip'))
    } catch { fail('No se pudo preparar el ZIP. Revisa la selección en Facturas.') }
    finally { setBusy(false) }
  }
  return <section className="ai-answer">
    <p>{filters}</p>
    <span className="ai-metric">{metric.label}</span>
    <div role="status">{items.length ? totals.map(t =>
      <strong key={t.currency}>{money(t.amount, t.currency)} · {t.count} {t.count === 1 ? 'factura' : 'facturas'}</strong>) : 'No hay facturas con estos filtros.'}</div>
    {query.estado !== 'all' && <p>Según el estado actual de cada factura y su fecha de emisión. Los importes incluyen la factura completa, incluso si hay pagos parciales.</p>}
    {Array.from(ranked, ([currency, rows]) => <section key={currency}>
      <h3>Clientes por facturación en {currency}</h3>
      <ol>{rows.slice(0, limit).map((r, i) =>
        <li key={i}>{i + 1}. {r.client.name} · {r.count} facturas · {money(r.amount, r.currency)}</li>)}</ol>
    </section>)}
    {query.accion !== 'ranking' && items.slice(0, limit).map(row =>
      <Link to={'/invoices/' + row.id} key={row.id}>
        <span>{row.number} · {row.client.name}</span><span>{formatDate(row.issueDate)} · {row.status === 'paid' ? 'Cobrada' : 'Pendiente'}</span>
        <b>{money(row[metric.field]!, row.currency)}</b>
      </Link>)}
    {(query.accion === 'ranking' ? [...ranked.values()].some(rows => rows.length > limit) : limit < items.length) &&
      <button className="prefs-btn" onClick={() => setLimit(limit + 20)}>Ver más</button>}
    {customer ? <button className="prefs-btn" disabled={busy} onClick={download}>
      {busy ? 'Preparando…' : 'Descargar ZIP de ' + customer.name}</button> :
      query.accion === 'zip' && <p>Para preparar un ZIP, filtra por un único cliente.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
