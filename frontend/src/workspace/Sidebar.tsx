import { useState } from 'react'
import {
  ArrowDownAZ, Bookmark, ChevronRight, ChevronsDownUp, ChevronsUpDown, CircleHelp,
  FolderClosed, PanelLeft, Search, Settings, X,
} from 'lucide-react'
import type { Profile } from '../types'
import { useAvailability } from '../assistant/model'
import { ProfileMenu } from './ProfileMenu'
import { assistant, dashboard, groups, shortcuts, type View } from './views'

interface SidebarProps {
  collapsed: boolean
  toggle: () => void
  active: string
  saved: View[]
  remove: (view: View) => void
  profiles: Profile[]
  profile: Profile
  selectProfile: (id: string) => void
  open: (path: string, duplicate?: boolean) => void
  show: (dialog: 'help' | 'search' | 'new-profile') => void
}

export function Sidebar({ collapsed, toggle, active, saved, remove, profiles, profile, selectProfile, open, show }: SidebarProps) {
  const { status } = useAvailability()
  const [bookmarks, setBookmarks] = useState(false)
  const [sorted, setSorted] = useState(false)
  const [folded, setFolded] = useState<string[]>([])
  const foldAll = folded.length < groups.length
  const toggleLabel = collapsed ? 'Ampliar barra lateral' : 'Contraer barra lateral'
  const nav = ({ path, name, icon: Icon }: View) => {
    const selected = path === active || (!bookmarks && active.startsWith(path + '/'))
    return <a key={path} href={path} title={name} aria-label={name} className="fm-nav-item"
      aria-current={selected ? 'page' : undefined}
      onClick={e => { e.preventDefault(); open(path, e.metaKey || e.ctrlKey) }}
      onAuxClick={e => { if (e.button === 1) { e.preventDefault(); open(path, true) } }}>
      <Icon />{!collapsed && <span>{name}</span>}
    </a>
  }

  return <>
    <div className="fm-sidebar-top">
      {!collapsed && <>
        <button className="fm-icon" title="Explorador" aria-pressed={!bookmarks} onClick={() => setBookmarks(false)}><FolderClosed /></button>
        <button className="fm-icon" title="Buscar vista" onClick={() => show('search')}><Search /></button>
        <button className="fm-icon" title="Marcadores" aria-pressed={bookmarks} onClick={() => setBookmarks(true)}><Bookmark /></button>
      </>}
      <button className="fm-icon fm-collapse" title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed} onClick={toggle}><PanelLeft /></button>
    </div>
    <aside className="fm-sidebar" aria-label="Barra lateral">
      <nav aria-label="Vistas">
        {bookmarks && !collapsed ? <>
          <h2 className="fm-caption">Marcadores</h2>
          {saved.map(view => <div key={view.path} className="fm-bookmark">{nav(view)}
            <button className="fm-icon" title={'Quitar ' + view.name} onClick={() => remove(view)}><X /></button>
          </div>)}
          {!saved.length && <p className="fm-hint">Usa el marcador de la barra superior para guardar una vista aquí.</p>}
        </> : <>
          <div className="fm-actions">
            {collapsed && <button className="fm-icon" title="Buscar vista" onClick={() => show('search')}><Search /></button>}
            {!collapsed && <>
              {shortcuts.map(({ path, name, icon: Icon }) =>
                <button key={path} className="fm-icon" title={name} onClick={() => open(path, true)}><Icon /></button>)}
              <button className="fm-icon" title="Ordenar alfabéticamente" aria-pressed={sorted} onClick={() => setSorted(!sorted)}><ArrowDownAZ /></button>
              <button className="fm-icon" title={foldAll ? 'Plegar grupos' : 'Desplegar grupos'}
                onClick={() => setFolded(foldAll ? groups.map(group => group.title) : [])}>
                {foldAll ? <ChevronsDownUp /> : <ChevronsUpDown />}
              </button>
            </>}
          </div>
          {nav(dashboard)}
          {status?.available && nav(assistant)}
          {groups.map(({ title, views }) => {
            const closed = folded.includes(title)
            return <div className="fm-group" key={title}>
              {!collapsed && <button className="fm-group-title" aria-expanded={!closed}
                onClick={() => setFolded(closed ? folded.filter(v => v !== title) : [...folded, title])}>
                <ChevronRight size={14} />{title}
              </button>}
              {(!closed || collapsed) && (sorted ? [...views].sort((a, b) => a.name.localeCompare(b.name, 'es')) : views).map(nav)}
            </div>
          })}
        </>}
      </nav>
      <footer>
        <ProfileMenu collapsed={collapsed} profile={profile} profiles={profiles}
          select={selectProfile} create={() => show('new-profile')} />
        <button className="fm-icon" title="Ayuda y atajos" onClick={() => show('help')}><CircleHelp /></button>
        <button className="fm-icon" title="Configuración" aria-pressed={active === '/settings'} onClick={() => open('/settings')}><Settings /></button>
      </footer>
    </aside>
  </>
}
