import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CornerDownLeft, Search } from 'lucide-react'
import { useAvailability } from '../assistant/model'
import { views } from './views'

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function Launcher({ active, pick, modal = false }: {
  active: boolean
  pick: (path: string, duplicate?: boolean) => void
  modal?: boolean
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const { status } = useAvailability()
  const visible = views.filter(view => (view.path !== '/assistant' || status?.available) && normalize(view.name).includes(normalize(query.trim())))
  useEffect(() => {
    if (active) input.current?.focus()
  }, [active])
  useEffect(() => {
    results.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  return <div className={'fm-launcher' + (modal ? ' modal' : '')}>
    {!modal && <h1>Nueva pestaña</h1>}
    <div className="fm-query">
      <Search size={18} />
      <input type="search" ref={input} placeholder="Buscar una vista…" aria-label="Buscar una vista"
        value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }}
        onKeyDown={event => {
          if (!visible.length) return
          if (event.key === 'Enter') pick((visible[index] ?? visible[0]).path, event.ctrlKey || event.metaKey)
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setIndex((index + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length)
          }
        }} />
    </div>
    <div className="fm-results" ref={results}>
      {visible.map(({ path, icon: Icon, name }, i) => <button key={path} className={index === i ? 'chosen' : ''}
        onMouseMove={() => setIndex(i)} onClick={event => pick(path, event.metaKey || event.ctrlKey)}>
        <Icon size={16} />{name}{index === i && <CornerDownLeft size={14} />}
      </button>)}
      {!visible.length && <p>No se han encontrado vistas.</p>}
    </div>
  </div>
}

export function Popup({ label, close, children }: { label: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={ref} aria-label={label} className="fm-popup" onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    {children}
  </dialog>
}
