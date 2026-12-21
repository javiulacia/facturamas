import { useEffect, useRef, useState } from 'react'
import { useRefreshOnChange } from '../workspace/refresh'
import type { Client, Profile } from '../types'
import { readList } from './profileReader'
import { aliasKey, change, clearMemory, memory, owner, storeMemory, type Memory, type Rule } from './preferences'

export function useMemory(id: string) {
  const [prefs, setPrefs] = useState(() => memory(id))
  useEffect(() => {
    const refresh = () => setPrefs(memory(id))
    window.addEventListener(change, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(change, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [id])
  return prefs.profile === id ? prefs : memory(id)
}

export function MemorySettings({ profile, enabled }: { profile: Profile; enabled: boolean }) {
  const id = profile.id!
  const prefs = useMemory(id)
  const [clients, setClients] = useState<Client[]>()
  const [rule, edit] = useState<Rule>()
  const [error, fail] = useState('')
  const [confirm, setConfirm] = useState(false)
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])
  useRefreshOnChange(close)
  function close() {
    job.current?.abort()
    setClients(undefined)
    edit(undefined)
    setConfirm(false)
  }
  async function load() {
    close()
    fail('')
    const controller = new AbortController()
    job.current = controller
    try {
      const rows = await readList(id, '/clients', controller.signal)
      if (!controller.signal.aborted) setClients(rows)
    } catch { if (!controller.signal.aborted) fail('No se pudieron comprobar las fichas.') }
  }
  function update(data: Partial<Memory>) {
    try { storeMemory({ ...memory(id), ...data }); fail(''); edit(undefined) }
    catch (e) { fail((e as Error).message) }
  }
  function save() {
    if (!clients || !rule || !owner(clients, id, rule)) return
    const alias = aliasKey(rule.alias)
    if (alias && clients.some(c => c.id !== rule.clientId &&
        [c.name, c.taxId, c.email || ''].some(name => aliasKey(name) === alias))) {
      fail('Ese alias identifica a otra ficha. Escoge otro.')
      return
    }
    const rules = memory(id).rules.filter(r => r.clientId !== rule.clientId)
    update({ rules: [...rules, { ...rule, confirmed: Date.now() }] })
  }
  if (!enabled && !prefs.enabled && !prefs.rules.length) return null
  const action = 'prefs-btn'
  return <section className="space-y-3" aria-label="Memoria del perfil">
    <h3>Memoria</h3>
    <p>Guarda en este Mac las preferencias que confirmes para {profile.name}. Se excluyen del chat del modelo y de las copias de Facturamas. Desactivar conserva los datos.</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.enabled}
      disabled={!enabled && !prefs.enabled} onChange={event => {
        close()
        update({ enabled: event.target.checked })
      }} />Usar memoria en este perfil</label>
    {prefs.enabled && <>
      <label>Despedida en recordatorios de cobro
        <select value={prefs.closing} onChange={e => update({ closing: e.target.value as Memory['closing'] })}>
          <option value="standard">Un saludo.</option><option value="brief">Gracias.</option>
          <option value="formal">Reciba un cordial saludo.</option>
        </select>
      </label>
      <p>Una preferencia por ficha. El alias sirve para buscar. Los demás campos se proponen en el borrador y requieren tu aceptación.</p>
      <button className={action} type="button" onClick={load}>Elegir cliente</button>
      {clients && <label>Ficha del perfil
        <select value={rule?.clientId ?? ''} onChange={e => {
          fail('')
          const client = clients.find(c => c.id === e.target.value)
          if (!client?.id) return edit(undefined)
          const existing = prefs.rules.find(item => item.clientId === client.id)
          edit(existing ?? { clientId: client.id, taxId: client.taxId, alias: '', concept: '', days: null,
            price: null, unit: 'hours', currency: profile.defaultCurrency || 'EUR', confirmed: Date.now() })
        }}>
          <option value="">Selecciona una ficha</option>
          {clients.filter(c => c.id && c.taxId).map(c => <option value={c.id} key={c.id}>{c.name} · {c.taxId}</option>)}
        </select></label>}
      {clients && rule && (owner(clients, id, rule) ? <div className="grid gap-3 md:grid-cols-2">
        <label>Alias de búsqueda<input value={rule.alias} maxLength={80}
          onChange={e => edit({ ...rule, alias: e.target.value })} /></label>
        <label>Concepto habitual<input value={rule.concept} maxLength={250}
          onChange={e => edit({ ...rule, concept: e.target.value })} /></label>
        <label>Precio sin IVA ({rule.currency})<input type="number" step="0.01" min="0" value={rule.price ?? ''}
          onChange={e => edit({ ...rule, price: e.target.value ? Number(e.target.value) : null })} /></label>
        <label>Unidad<select value={rule.unit} onChange={e => edit({ ...rule, unit: e.target.value as Rule['unit'] })}>
          <option value="hours">Por hora</option><option value="service">Por servicio</option></select></label>
        <label>Plazo de factura en días<input type="number" min="0" max="3650" value={rule.days ?? ''}
          onChange={e => edit({ ...rule, days: e.target.value ? Number(e.target.value) : null })} /></label>
        <button type="button" className={action} onClick={save}>Confirmar preferencia</button>
      </div> : <p>El NIF ha cambiado o es ambiguo. Revisa la ficha y olvida la preferencia anterior.</p>)}
    </>}
    {prefs.rules.map(item => <div key={item.clientId} className="flex flex-wrap gap-2 items-center">
      <span>{[item.taxId, item.alias, item.concept, item.price != null && item.price + ' ' + item.currency +
        (item.unit === 'hours' ? '/h' : '/servicio'), item.days != null && item.days + ' días',
        new Date(item.confirmed).toLocaleDateString('es-ES')].filter(Boolean).join(' · ')}</span>
      <button type="button" className={action} onClick={() =>
        update({ rules: memory(id).rules.filter(r => r.clientId !== item.clientId) })}>Olvidar {item.taxId}</button>
    </div>)}
    {confirm ? <div className="flex gap-2">
      <button className={action} type="button" onClick={() => {
        if (clearMemory(id)) { close(); fail('') } else fail('No se pudo borrar la memoria.')
      }}>Confirmar borrado de la memoria de {profile.name}</button>
      <button className={action} type="button" onClick={() => setConfirm(false)}>Cancelar</button>
    </div> : <button type="button" className={action} onClick={() => setConfirm(true)}>Borrar memoria del perfil</button>}
    {error && <p role="alert">{error}</p>}
  </section>
}
