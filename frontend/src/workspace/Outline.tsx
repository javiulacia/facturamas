import { useEffect, useState } from 'react'
import { Heading, X } from 'lucide-react'
import type { Tab } from './tabs'
import { describe } from './views'

export default function Outline({ tab, tabs, select, close }: {
  tab: Tab; tabs: Tab[]; select: (id: number) => void; close: () => void
}) {
  const [headings, setHeadings] = useState<HTMLElement[]>([])
  useEffect(() => {
    const panel = document.getElementById('pane-' + tab.id)!
    const read = () => setHeadings([...panel.querySelectorAll<HTMLElement>('h1, h2, h3')].filter(el => el.offsetHeight))
    read()
    const observer = new MutationObserver(read)
    observer.observe(panel, { subtree: true, childList: true, characterData: true })
    return () => observer.disconnect()
  }, [tab.id, tab.path])
  return <aside className="fm-outline">
    <div className="fm-caption">Índice<button className="fm-icon" title="Cerrar panel" onClick={close}><X /></button></div>
    {headings.map((el, i) => <button key={i} className="fm-nav-item" title={el.innerText}
      onClick={() => el.scrollIntoView({ block: 'start' })}>
      <Heading /><span>{el.innerText}</span>
    </button>)}
    {!headings.length && <p className="fm-hint">Esta vista no tiene apartados.</p>}
    <div className="fm-caption">Pestañas abiertas</div>
    {tabs.map(t => {
      const { name, icon: Icon } = describe(t)
      return <button className="fm-nav-item" aria-current={t.id === tab.id ? 'page' : undefined} key={t.id} onClick={() => select(t.id)}>
        <Icon /><span>{name}</span>
      </button>
    })}
  </aside>
}
