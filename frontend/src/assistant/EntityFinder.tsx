import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Search, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { categories, rankEntities, searchTerm, type Category } from './domain/entitySearch'
import { loadEntityIndex } from './entityIndex'
import './entityFinder.css'

type Props = {
  profileId: string
  onClose: () => void
  onSelectCustomer?: (name: string, taxId: string) => void
}

const pageSize = 20

export default function EntityFinder(props: Props) {
  // Remount before rendering a different profile, including during a slow GET.
  return <Panel key={props.profileId} {...props} />
}

function Panel({ profileId, onClose, onSelectCustomer }: Props) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<Category | ''>('')
  const [limit, setLimit] = useState(pageSize)
  const [retry, setRetry] = useState(0)
  const [index, setIndex] = useState<Awaited<ReturnType<typeof loadEntityIndex>>>()
  const results = useRef<HTMLUListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const query = useMemo(() => searchTerm(text, true), [text])
  const active = !!query

  useEffect(() => {
    setIndex(undefined)
    if (!active) return
    const controller = new AbortController()
    loadEntityIndex(profileId, controller.signal).then(data => {
      if (!controller.signal.aborted) setIndex(data)
    }).catch(() => {
      if (!controller.signal.aborted) setIndex({ items: [], missing: ['datos del perfil'] })
    })
    return () => controller.abort()
  }, [profileId, active, retry])

  const matches = useMemo(() => query && index ? rankEntities(index.items, query, kind || undefined) : [],
    [index, kind, query])
  const count = matches.length
  const status = !query ? 'Escribe al menos tres letras o un número de documento.'
    : !index ? 'Buscando en el perfil…'
    : !count ? (index.missing.length ? 'Sin coincidencias en las fuentes disponibles.' : 'Sin coincidencias en este perfil.')
    : count === 1 ? '1 resultado' : count + ' resultados'

  return <section className="ai-finder" aria-label="Buscador local" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const links = Array.from(results.current?.querySelectorAll('a') ?? [])
    const current = links.indexOf(event.target as HTMLAnchorElement)
    if (current < 0 && event.target !== input.current) return
    event.preventDefault()
    const next = event.key === 'ArrowDown' ? Math.min(current + 1, links.length - 1) : current - 1
    const target = links[next] ?? input.current
    target?.focus()
  }}>
    <div className="ai-finder-head">
      <Search size={16} aria-hidden="true" />
      <strong>Buscar en este perfil</strong>
      <button type="button" onClick={onClose} aria-label="Cerrar buscador"><X size={17} /></button>
    </div>
    <div className="ai-finder-fields">
      <input autoFocus ref={input} type="search" autoComplete="off" spellCheck={false} value={text} maxLength={250}
        aria-label="Buscar en este perfil" placeholder="Nombre, NIF, correo, número o concepto…"
        onChange={event => { setText(event.target.value); setLimit(pageSize) }} />
      <select aria-label="Tipo de resultado" value={kind}
        onChange={event => { setKind(event.target.value as Category | ''); setLimit(pageSize) }}>
        <option value="">Todas las categorías</option>
        {Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    <div className="ai-finder-info">
      <span role="status">{status}</span>
      <span>Solo en este Mac</span>
    </div>
    {!!index?.missing.length && <div className="ai-finder-warning" role="alert">
      No se ha podido consultar {index.missing.join(', ')}.
      <button type="button" className="prefs-btn" onClick={() => setRetry(value => value + 1)}>Reintentar</button>
    </div>}
    {!!count && <ul key={kind + ':' + text} ref={results} className="ai-finder-results">
      {matches.slice(0, limit).map(({ entity, approximate }, i) => {
        const { name, detail, to, customerTaxId } = entity
        const url = to ?? '/clients'
        return <li key={i}>
          <Link to={url} onClick={onClose}>
            <span>
              <small>{categories[entity.kind]}{approximate && ' · Coincidencia aproximada'}</small>
              <strong>{name}</strong>
              {detail && <span>{detail}</span>}
            </span>
            <span className="ai-finder-target">{!url.slice(1).includes('/') && 'Abrir lista'} <ArrowUpRight size={14} /></span>
          </Link>
          {onSelectCustomer && customerTaxId && <button type="button" className="prefs-btn" onClick={() => {
            onSelectCustomer(name, customerTaxId)
            onClose()
          }}>Elegir cliente</button>}
        </li>
      })}
      {count > limit && <li><button type="button" className="prefs-btn"
        onClick={() => setLimit(value => value + pageSize)}>Mostrar más ({count - limit} restantes)</button></li>}
    </ul>}
  </section>
}
