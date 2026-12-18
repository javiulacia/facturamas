import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Building2, Check, ChevronsUpDown, Plus, UserRound } from 'lucide-react'
import type { Profile } from '../types'

interface ProfileMenuProps {
  collapsed: boolean
  profile: Profile
  profiles: Profile[]
  select: (id: string) => void
  create: () => void
}

export function ProfileMenu({ collapsed, profile, profiles, select, create }: ProfileMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const name = (profile.type === 'company' ? 'Sociedad' : 'Autónomo') + ' · ' + profile.name
  const Icon = collapsed ? (profile.type === 'company' ? Building2 : UserRound) : ChevronsUpDown

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus()
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  function navigate(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    const items = Array.from(menu.current!.querySelectorAll('button'))
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const keys: Record<string, number> = {
      ArrowDown: (current + 1) % items.length,
      ArrowUp: (current - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }
    if (event.key in keys) {
      event.preventDefault()
      items[keys[event.key]].focus()
    }
  }

  return <div className="fm-profiles" ref={root}>
    <button className="fm-profile" title={name} ref={trigger}
      aria-label={'Perfil · ' + name} aria-expanded={open} aria-haspopup="menu"
      onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          setOpen(true)
        }
      }}>
      <Icon />{!collapsed && <span>{profile.name}</span>}
    </button>
    {open && <div role="menu" aria-label="Perfiles" className="fm-profile-menu" ref={menu} onKeyDown={navigate}>
      <h2>Perfiles</h2>
      <div className="fm-profile-list">
        {profiles.map(item => {
          const selected = item.id === profile.id
          const company = item.type === 'company'
          return <button key={item.id} role="menuitemradio" aria-checked={selected} tabIndex={-1}
            title={item.name} onClick={() => {
              close()
              if (item.id && !selected) select(item.id)
            }}>
            {company ? <Building2 /> : <UserRound />}
            <span>{item.name}<small>
              {company ? 'Sociedad' : 'Autónomo'} · {item.taxId && item.taxId !== 'PENDIENTE' ? item.taxId : 'Sin configurar'}
            </small></span>
            {selected && <Check className="fm-selected" />}
          </button>
        })}
      </div>
      <button role="menuitem" className="fm-add-profile" tabIndex={-1} onClick={() => { close(); create() }}>
        <Plus />Nuevo perfil
      </button>
    </div>}
  </div>
}
