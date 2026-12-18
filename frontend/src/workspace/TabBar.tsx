import { useEffect, useRef, type Dispatch } from 'react'
import { ArrowLeft, ArrowRight, Bookmark, ChevronDown, Copy, Ellipsis, PanelRight, Plus, X } from 'lucide-react'
import { blank, type Action, type Tab, type Workspace } from './tabs'
import { describe } from './views'

interface BarProps {
  state: Workspace
  tab: Tab
  dispatch: Dispatch<Action>
  open: (path: string, duplicate?: boolean) => void
  close: (id: number, others?: boolean) => void
  marked: boolean
  mark: () => void
  right: boolean
  toggleRight: () => void
}

export function TabBar({ state, tab, dispatch, open, close, marked, mark, right, toggleRight }: BarProps) {
  const { tabs, active } = state
  const view = describe(tab)
  const strip = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDetailsElement>(null)
  const menu = useRef<HTMLDetailsElement>(null)
  const drag = useRef<number | null>(null)

  function dismiss() {
    if (list.current) list.current.open = false
    if (menu.current) menu.current.open = false
  }
  useEffect(() => {
    dismiss()
    const el = strip.current!
    const reveal = () => el.querySelector('.fm-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(el)
    return () => resize.disconnect()
  }, [active, tabs.length, tab.path])
  useEffect(() => {
    const outside = (e: Event) => {
      if (list.current && !list.current.contains(e.target as Node)) list.current.open = false
      if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  return <>
    <div className="fm-bar">
      <div className="fm-tabs" role="tablist" aria-label="Pestañas abiertas" ref={strip}
        onWheel={e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY }}>
        {tabs.map((item, index) => {
          const { name, icon: Icon } = describe(item)
          return <div key={item.id} className={'fm-tab' + (item.id === active ? ' active' : '')}
            draggable onDragStart={e => { drag.current = item.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', name) }}
            onDragEnd={() => { drag.current = null }}
            onDragOver={e => { if (drag.current !== null) e.preventDefault() }}
            onDrop={e => {
              if (drag.current === null) return
              e.preventDefault()
              dispatch({ type: 'move', id: drag.current, to: item.id })
            }}
            onAuxClick={e => { if (e.button === 1) close(item.id) }}>
            <button type="button" role="tab" id={'tab-' + item.id} title={name} aria-controls={'pane-' + item.id}
              tabIndex={active === item.id ? 0 : -1} aria-selected={active === item.id}
              onClick={() => dispatch({ type: 'select', id: item.id })}
              onKeyDown={e => {
                if (e.key === 'Delete') close(item.id)
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  const next = tabs[(index + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length]
                  dispatch({ type: 'select', id: next.id })
                  document.getElementById('tab-' + next.id)?.focus()
                }
              }}>
              {item.path !== blank && <Icon size={15} />}<span>{name}</span>
            </button>
            <button className={'fm-icon fm-close' + (item.dirty ? ' dirty' : '')} title={'Cerrar ' + name + (item.dirty ? ' · Sin guardar' : '')}
              aria-label={'Cerrar ' + name} onClick={() => close(item.id)}><X /></button>
          </div>
        })}
      </div>
      <button className="fm-icon fm-add" title="Nueva pestaña" aria-label="Nueva pestaña" onClick={() => open(blank)}><Plus /></button>
      <div className="fm-spacer" />
      <details className="fm-menu" ref={list}>
        <summary className="fm-icon" title="Pestañas abiertas"><ChevronDown /></summary>
        <div>
          {tabs.map(t => {
            const { name, icon: Icon } = describe(t)
            return <button key={t.id} aria-current={active === t.id} onClick={() => { dismiss(); dispatch({ type: 'select', id: t.id }) }}>
              <Icon /><span>{name}</span>
            </button>
          })}
        </div>
      </details>
      <button className="fm-icon fm-right-toggle" title="Panel derecho" aria-pressed={right} onClick={toggleRight}><PanelRight /></button>
    </div>
    <div className="fm-toolbar">
      <button className="fm-icon" title="Atrás" disabled={!state.back.length} onClick={() => dispatch({ type: 'back' })}><ArrowLeft /></button>
      <button className="fm-icon" title="Adelante" disabled={!state.forward.length} onClick={() => dispatch({ type: 'forward' })}><ArrowRight /></button>
      <span className="fm-title">{view.name}</span>
      {tab.dirty && <small>Sin guardar</small>}
      <div className="fm-spacer" />
      {tab.path !== blank && <button className="fm-icon" title={marked ? 'Quitar de marcadores' : 'Añadir a marcadores'}
        aria-pressed={marked} onClick={mark}><Bookmark fill={marked ? 'currentColor' : 'none'} /></button>}
      <details className="fm-menu" ref={menu}>
        <summary className="fm-icon" title="Opciones de pestaña"><Ellipsis /></summary>
        <div onClick={dismiss}>
          <button onClick={() => open(tab.path, true)}><Copy />Abrir otra pestaña de esta vista</button>
          <button disabled={tabs.length < 2} onClick={() => close(active, true)}><X />Cerrar las demás pestañas</button>
          <button onClick={() => close(active)}><X />Cerrar pestaña</button>
        </div>
      </details>
    </div>
  </>
}
