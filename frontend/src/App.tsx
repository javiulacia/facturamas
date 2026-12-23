import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { AvailabilityContext, useModelStatus } from './assistant/model'
import UpdateNotice from './components/UpdateNotice'
import { getStoredActiveProfileId, profilesAPI, setStoredActiveProfileId } from './services/api'
import type { Profile } from './types'
import { readPreference, savePreference } from './utils/preferences'
import { blank, reduceTabs, start, tabsToClose, type CloseMode } from './workspace/tabs'
import { describe, type View } from './workspace/views'
import { Sidebar } from './workspace/Sidebar'
import { ProfileSetup } from './workspace/ProfileSetup'
import { hasProfileId } from './utils/newProfile'
import { TabBar } from './workspace/TabBar'
import { ViewPane } from './workspace/ViewPane'
import type { SettingsSection } from './pages/Settings'
import { Launcher, Popup } from './workspace/Launcher'
import Outline from './workspace/Outline'
import './styles/obsidian-content.css'
import './App.css'

const desktop = window.invoicesDesktop
const mac = desktop?.os === 'darwin'
const mod = mac || navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl + '
const keys: Record<string, string> = {
  t: 'new-tab', w: 'close-tab', b: 'toggle-sidebar', k: 'search', ',': 'settings',
}
const shortcuts = [
  ['Nueva pestaña', 'T'], ['Cerrar pestaña', 'W'], ['Buscar vista', 'K'],
  ['Plegar o ampliar el menú', 'B'], ['Configuración', ','],
  ['Pestaña anterior o siguiente', '⇧ [ / ]'], ['Abrir otra copia de una vista', 'Clic'],
]

function currentPath() {
  const path = location.pathname.replace(/\/$/, '')
  return describe({ path }).path === path ? path : '/dashboard'
}

// Old links and bookmarks open the accounting section of the same settings tab.
function destination(url: string) {
  const [path, hash] = url.split('#')
  return path === '/accounting-setup' ? { path: '/settings', hash: 'accounting' } : { path, hash }
}

function isSettingsSection(value?: string): value is SettingsSection {
  return value === 'backups' || value === 'accounting' || value === 'hacienda' || /^hacienda\/\d{4}\/\w+$/.test(value ?? '')
}

function readSaved(key: string) {
  try {
    const saved: { path: string; name: string }[] = JSON.parse(readPreference(key) || '[]')
    return saved.filter(item => typeof item?.name === 'string' && typeof item.path === 'string')
      .map(item => ({ ...describe(item), name: item.name })).filter(item => item.path !== blank)
  } catch { return [] }
}

function Workspace({ profile, profiles, selectProfile, reloadProfiles, addProfile }: {
  profile: Profile
  profiles: Profile[]
  selectProfile: (id: string) => void
  reloadProfiles: () => void
  addProfile: (profile: Profile) => void
}) {
  const availability = useModelStatus(profile.id!)
  const [state, dispatch] = useReducer(reduceTabs, null, () => start(destination(currentPath()).path))
  const [collapsed, setCollapsed] = useState(() => readPreference('fm.collapsed') === 'true' || innerWidth < 760)
  const [right, setRight] = useState(false)
  const [dialog, show] = useState<'help' | 'search' | 'new-profile' | null>(null)
  const [notice, setNotice] = useState('')
  const savedKey = 'fm.bookmarks.' + profile.id
  const [saved, setSaved] = useState(() => readSaved(savedKey))
  const [anchor, setAnchor] = useState<string | undefined>(() => destination(currentPath() + location.hash).hash)
  const active = state.tabs.find(tab => tab.id === state.active)!
  const title = describe(active).name
  const modified = state.tabs.some(tab => tab.dirty)
  const toggle = () => setCollapsed(previous => !previous)

  const open = useCallback((url: string, duplicate = false) => {
    const { path, hash } = destination(url)
    show(null)
    setAnchor(hash)
    dispatch({ type: 'open', path, duplicate })
    if (innerWidth < 760) setCollapsed(true)
  }, [])

  const close = (id: number, type: CloseMode = 'close') => {
    const unsaved = tabsToClose(state.tabs, id, type).filter(tab => tab.dirty).length
    const warning = unsaved > 1 ? 'Se perderán los cambios sin guardar de ' + unsaved + ' pestañas.' : 'Se perderán los cambios sin guardar.'
    if (unsaved && !window.confirm(warning + ' ¿Cerrar de todas formas?')) return
    dispatch({ type, id })
  }

  function bookmark(view: View) {
    const next = saved.some(item => item.path === view.path) ? saved.filter(item => item.path !== view.path) : [...saved, view]
    setSaved(next)
    savePreference(savedKey, JSON.stringify(next.map(({ name, path }) => ({ name, path }))))
  }

  useEffect(() => { savePreference('fm.collapsed', String(collapsed)) }, [collapsed])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => { document.title = title + ' · Facturamas' }, [title])
  useEffect(() => {
    if (currentPath() !== active.path) {
      if (desktop || currentPath() === '/accounting-setup') history.replaceState(null, '', active.path)
      else history.pushState(null, '', active.path)
    }
    const pop = () => open(currentPath() + location.hash)
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [active.path, open])
  useEffect(() => {
    if (!anchor) return
    if (anchor.startsWith('year/') && active.path === '/fiscal-calendar') return
    if (active.path === '/settings' && (!anchor.startsWith('hacienda/') || anchor.endsWith('/territory'))) {
      document.getElementById('pane-' + active.id)?.scrollTo(0, 0)
    }
    setAnchor(undefined)
  }, [active.id, active.path, anchor])

  useEffect(() => {
    const command = (name: string) => {
      if (dialog === 'new-profile') return
      if (dialog) { show(null); return }
      switch (name) {
        case 'assistant': open('/assistant', true); break
        case 'assistant-invoice': dispatch({ type: 'open', path: '/assistant', input: { mode: 'invoices' } }); break
        case 'assistant-budget': dispatch({ type: 'open', path: '/assistant', input: { mode: 'budgets' } }); break
        case 'assistant-query': dispatch({ type: 'open', path: '/assistant', input: { mode: 'query' } }); break
        case 'new-tab': open(blank); break
        case 'close-tab': close(active.id); break
        case 'toggle-sidebar': toggle(); break
        case 'settings': open('/settings'); break
        case 'search': show('search'); break
        case 'prev-tab':
        case 'next-tab': {
          const n = state.tabs.length
          const index = (state.tabs.indexOf(active) + (name === 'next-tab' ? 1 : -1) + n) % n
          dispatch({ type: 'select', id: state.tabs[index].id })
          break
        }
      }
    }
    const native = (event: Event) => command((event as CustomEvent<string>).detail)
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog) {
        if (innerWidth < 760) setCollapsed(true)
        setRight(false)
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || desktop?.nativeCommands) return
      const action = e.shiftKey ? (e.code === 'BracketLeft' ? 'prev-tab' : e.code === 'BracketRight' ? 'next-tab' : '') : keys[e.key.toLowerCase()]
      if (action) { e.preventDefault(); command(action) }
    }
    window.addEventListener('facturamas:command', native)
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('facturamas:command', native)
      window.removeEventListener('keydown', keyboard)
    }
  })

  useEffect(() => {
    desktop?.assistantWorkspace?.(!dialog)
    return () => { desktop?.assistantWorkspace?.(false) }
  }, [dialog])

  return <AvailabilityContext.Provider value={availability}>
    <div data-profile={profile.id} className={'fm-workspace' + (collapsed ? ' is-compact' : '') + (mac ? ' is-mac' : '') + (right ? ' with-outline' : '')}>
    <Sidebar collapsed={collapsed} toggle={toggle} profiles={profiles} profile={profile} active={active.path}
      saved={saved} remove={bookmark} open={open} show={show}
      selectProfile={id => {
        if (modified && !window.confirm('Cambiar de perfil cerrará las pestañas. ¿Descartar los cambios sin guardar?')) return
        history.replaceState(null, '', active.path.split('/').length === 2 ? active.path : '/dashboard')
        selectProfile(id)
      }} />
    {!collapsed && <button className="fm-scrim" aria-label="Cerrar menú" onClick={toggle} />}
    <TabBar state={state} tab={active} dispatch={dispatch} open={open} close={close}
      marked={saved.some(v => v.path === active.path)} mark={() => bookmark(describe(active))}
      right={right} toggleRight={() => setRight(!right)} />
    <main className="fm-main">
      {import.meta.env.VITE_MAC_APP_STORE !== '1' && <div className="fm-page"><UpdateNotice /></div>}
      {state.tabs.map(tab => <ViewPane key={tab.id} tab={tab} active={active.id === tab.id} open={open}
        profile={profile} dispatch={dispatch} reloadProfiles={reloadProfiles}
        calendarYear={tab.id === active.id && anchor?.startsWith('year/') ? Number(anchor.slice(5)) : undefined}
        settingsSection={tab.id === active.id && isSettingsSection(anchor) ? anchor : undefined} />)}
    </main>
    {right && <Outline tab={active} tabs={state.tabs} select={id => dispatch({ type: 'select', id })} close={() => setRight(false)} />}
    {dialog === 'new-profile' && <ProfileSetup keepDrafts={modified} close={() => show(null)}
      created={created => {
        addProfile(created)
        show(null)
        if (modified) {
          setNotice('Perfil creado · ' + created.name + '. Tus borradores siguen abiertos.')
          return
        }
        history.replaceState(null, '', '/settings')
        selectProfile(created.id)
      }} />}
    {notice && <div className="fm-profile-notice" role="status">{notice}</div>}
    {(dialog === 'help' || dialog === 'search') && <Popup label={dialog === 'search' ? 'Buscar vista' : 'Ayuda y atajos'} close={() => show(null)}>
      {dialog === 'search' ? <Launcher modal active pick={open} /> : <div className="fm-help">
        <h2>Atajos de Facturamas</h2>
        {shortcuts.map(([label, key]) => <p key={label}>{label}<kbd>{mod}{key}</kbd></p>)}
        <p>Arrastra las pestañas para cambiar su orden.</p>
        <button onClick={() => show(null)}>Cerrar</button>
      </div>}
    </Popup>}
  </div>
  </AvailabilityContext.Provider>
}

export default function App() {
  const [profiles, setProfiles] = useState<Profile[] | null>(null)
  const [current, setCurrent] = useState('')
  const [failed, setFailed] = useState(false)
  const revision = useRef(0)
  const selectProfile = (id: string) => {
    setStoredActiveProfileId(id)
    setCurrent(id)
  }
  const load = useCallback(async () => {
    const request = ++revision.current
    setFailed(false)
    try {
      const { data } = await profilesAPI.listProfiles()
      if (request !== revision.current) return
      if (!Array.isArray(data) || !data.every(hasProfileId)) throw Error('Perfiles no válidos')
      if (!data.length) {
        selectProfile('')
        setProfiles([])
        return
      }
      const id = getStoredActiveProfileId()
      selectProfile((data.find(p => p.id === id) || data.find(p => p.isDefault) || data[0]).id)
      setProfiles(data)
    } catch { if (request === revision.current) setFailed(true) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (profiles?.length === 0) return <ProfileSetup created={created => {
    revision.current++
    history.replaceState(null, '', '/dashboard')
    selectProfile(created.id)
    setProfiles([created])
  }} />
  const profile = profiles?.find(p => p.id === current)
  if (!profiles || !profile) return <div className="fm-loading">{failed
    ? <button onClick={load}>No se pudieron cargar los perfiles. Reintentar</button>
    : 'Abriendo Facturamas…'}</div>
  return <Workspace key={current} profile={profile} profiles={profiles} selectProfile={selectProfile} reloadProfiles={load}
    addProfile={created => {
      revision.current++
      setProfiles(previous => [...(previous ?? []).filter(p => p.id !== created.id), created])
    }} />
}
