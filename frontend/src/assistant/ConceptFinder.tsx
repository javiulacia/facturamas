import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ScanSearch, X } from 'lucide-react'
import { formatCurrency, formatDate } from '../utils'
import { searchConcepts, type Search } from './conceptSearch'

type Props = { profileId: string; onClose: () => void; taxId?: string; onChoose?: (concept: string) => void }
const units = { service: 'servicio', days: 'día', hours: 'h' }

export default function ConceptFinder({ profileId, onClose, taxId, onChoose }: Props) {
  const [query, set] = useState<Search>({ text: '', from: '', to: '', expand: true, taxId })
  const [result, show] = useState<Awaited<ReturnType<typeof searchConcepts>>>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [limit, page] = useState(20)
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])
  function update(patch: Partial<Search>) {
    job.current?.abort()
    set({ ...query, ...patch })
    show(undefined)
    fail('')
    wait(false)
    page(20)
  }
  async function search() {
    update({})
    const controller = new AbortController()
    job.current = controller
    wait(true)
    try {
      const data = await searchConcepts(profileId, query, controller.signal)
      if (!controller.signal.aborted) show(data)
    } catch {
      if (!controller.signal.aborted) fail('No se pudo completar la búsqueda. Revisa el concepto y las fechas.')
    } finally { if (!controller.signal.aborted) wait(false) }
  }
  return <section className="ai-finder" aria-label="Trabajos similares" onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
  }}>
    <div className="ai-finder-head"><ScanSearch size={16}/>Trabajos similares
      <button type="button" onClick={onClose} aria-label="Cerrar conceptos"><X size={17} /></button></div>
    <form className="ai-finder-fields" onSubmit={e => { e.preventDefault(); void search() }}>
      <input autoFocus aria-label="Concepto a buscar" placeholder="Ej. formación en idiomas" value={query.text}
        maxLength={180} onChange={e => update({ text: e.target.value })} />
      <label>Desde <input type="date" value={query.from} max={query.to} onChange={e => update({ from: e.target.value })} /></label>
      <label>Hasta <input type="date" value={query.to} min={query.from} onChange={e => update({ to: e.target.value })} /></label>
      <button type="submit" className="prefs-btn" disabled={busy || query.text.trim().length < 3}>Buscar conceptos</button>
    </form>
    <label><input type="checkbox" checked={query.expand} onChange={e => update({ expand: e.target.checked })} />
      Incluir sinónimos de Apple Intelligence. Solo se envía al modelo local lo que escribas aquí.</label>
    {taxId && <label><input type="checkbox" checked={!!query.taxId}
      onChange={e => update({ taxId: e.target.checked ? taxId : undefined })} /> Solo cliente del borrador · {taxId}</label>}
    {busy && <div role="status">Consultando historial… <button className="prefs-btn" onClick={() => update({})}>Cancelar</button></div>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <div role="status" className="ai-finder-info">{result.hits.length} líneas · Facturas emitidas y cobradas
        {result.unavailable ? ' · Sinónimos no disponibles. Se muestran coincidencias directas.' :
          result.terms.length ? ' · Términos sugeridos por IA · ' + result.terms.join(', ') : ''}</div>
      <ul className="ai-finder-results">{result.hits.slice(0, limit).map(({ invoice, line, via }, i) =>
        <li key={invoice.id + '-' + i}>
          <Link to={'/invoices/' + invoice.id} onClick={onClose}><span className="break-words">
            <strong>{line.description}</strong><br />{invoice.number} · {formatDate(invoice.issueDate)} · {invoice.client.name}
            {via && <small> · Por similitud con «{via}»</small>}
          </span><span>{formatCurrency(line.unitPrice, invoice.currency)}/{units[invoice.billingUnit]}</span></Link>
          {onChoose && taxId && invoice.client.taxId === taxId && line.description.length <= 2000 &&
            <button type="button" className="prefs-btn" onClick={() => { onChoose(line.description); onClose() }}>Usar solo concepto</button>}
        </li>)}</ul>
      {limit < result.hits.length && <button className="prefs-btn" onClick={() => page(limit + 20)}>Ver más</button>}
    </>}
  </section>
}
