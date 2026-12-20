import { useEffect, useLayoutEffect, useRef, useState, type Dispatch } from 'react'
import { ArrowLeft, ArrowRight, ArrowRightToLine, Bookmark, ChevronDown, Copy, Ellipsis, PanelRight, Plus, SquareX, X } from 'lucide-react'
import { blank, type Action, type CloseMode, type Tab, type Workspace } from './tabs'
import { describe } from './views'

interface BarProps {
  state: Workspace
  tab: Tab
  dispatch: Dispatch<Action>
  open: (path: string, duplicate?: boolean) => void
  close: (id: number, mode?: CloseMode) => void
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
  const [context, setContext] = useState<{ id: number; x: number; y: number } | null>(null)
  const popup = useRef<HTMLDivElement>(null)

  function dismiss() {
    setContext(null)
    if (list.current) list.current.open = false
    if (menu.current) menu.current.open = false
  }
  useLayoutEffect(() => {
    const el = popup.current
    if (!context || !el) return
    el.style.left = Math.max(6, Math.min(context.x, innerWidth - el.offsetWidth - 6)) + 'px'
    el.style.top = Math.max(6, Math.min(context.y, innerHeight - el.offsetHeight - 6)) + 'px'
    el.querySelector('button')?.focus({ preventScroll: true })
  }, [context])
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
      if (popup.current && !popup.current.contains(e.target as Node)) setContext(null)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  }, [])

  function navigateMenu(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.stopPropagation()
      dismiss()
      document.getElementById('tab-' + active)?.focus({ preventScroll: true })
      return
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const keys: Record<string, number> = {
      ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length,
      Home: 0, End: items.length - 1,
    }
    if (event.key in keys) {
      event.preventDefault()
      items[keys[event.key]].focus()
    }
  }

  function closeOptions(id: number, contextual = false) {
    const props = contextual ? { role: 'menuitem', tabIndex: -1 } : {}
    return <>
      <button {...props} onClick={() => close(id)}><X />Cerrar pestaña</button>
      <button {...props} disabled={tabs.length < 2} onClick={() => close(id, 'only')}><X />Cerrar las demás pestañas</button>
      <button {...props} disabled={tabs[tabs.length - 1].id === id} onClick={() => close(id, 'closeRight')}>
        <ArrowRightToLine />Cerrar a la derecha
      </button>
      <button {...props} onClick={() => close(id, 'closeAll')}><SquareX />Cerrar todas</button>
    </>
  }

  return <>
    <div className="fm-bar">
      <div className="fm-tabs" role="tablist" aria-label="Pestañas abiertas" ref={strip}
        onScroll={() => setContext(null)}
        onWheel={e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY }}>
        {tabs.map((item, index) => {
          const { name, icon: Icon } = describe(item)
          return <div key={item.id} className={'fm-tab' + (item.id === active ? ' active' : '')}
            data-context={context?.id === item.id || undefined}
            onContextMenu={e => {
              e.preventDefault()
              dismiss()
              setContext({ id: item.id, x: e.clientX, y: e.clientY })
            }}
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
              aria-haspopup="menu"
              tabIndex={active === item.id ? 0 : -1} aria-selected={active === item.id}
              onClick={() => dispatch({ type: 'select', id: item.id })}
              onKeyDown={e => {
                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                  e.preventDefault()
                  const rect = e.currentTarget.getBoundingClientRect()
                  dismiss()
                  setContext({ id: item.id, x: rect.left, y: rect.bottom })
                }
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
    {context && <div className="fm-menu fm-tab-context" ref={popup}>
      <div role="menu" aria-labelledby={'tab-' + context.id} onClick={dismiss} onKeyDown={navigateMenu}
        onContextMenu={e => e.preventDefault()}>
        {closeOptions(context.id, true)}
      </div>
    </div>}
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
          {closeOptions(active)}
        </div>
      </details>
    </div>
  </>
}
