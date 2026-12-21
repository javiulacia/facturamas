import { useEffect, useRef, useState } from 'react'
import { formatCurrency } from '../utils'
import { identityKey, matchingDraftClients } from './domain/customers'
import type { Proposal } from './domain/documents'
import { readList } from './profileReader'
import { aliasKey, fill, memory, owner, storeMemory } from './preferences'
import { useMemory } from './MemorySettings'

type Props = { profileId: string; currency: string; proposal: Proposal; apply: (draft: Proposal['draft']) => void }
export function PreferenceSuggestion({ profileId, currency, proposal: { draft, kind }, apply }: Props) {
  const prefs = useMemory(profileId)
  const [message, setMessage] = useState('')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [draft, prefs])
  const rules = prefs.rules.filter(r => identityKey(r.taxId) === identityKey(draft.sourceTaxId ?? ''))
  if (!prefs.enabled || rules.length !== 1) return null
  const item = rules[0]
  const next = fill(draft, item, currency, kind === 'invoices')
  if (!next) return null
  const summary = [draft.concepto !== next.concepto && next.concepto, next.precioHora !== draft.precioHora &&
    formatCurrency(next.precioHora!, currency) + (next.precioFijo ? '/servicio' : '/h'),
    next.vencimientoDias !== draft.vencimientoDias && next.vencimientoDias + ' días'].filter(Boolean).join(' · ')
  async function accept() {
    if (job.current && !job.current.signal.aborted) return
    const controller = new AbortController()
    job.current = controller
    setMessage('Comprobando ficha…')
    try {
      const clients = await readList(profileId, '/clients', controller.signal)
      if (controller.signal.aborted) return
      const current = owner(clients, profileId, item)
      if (!current || identityKey(current.name) !== identityKey(draft.cliente) ||
          JSON.stringify(prefs) !== JSON.stringify(memory(profileId))) {
        setMessage('La ficha o la preferencia ha cambiado. Revisa la memoria del perfil.')
        return
      }
      setMessage('')
      apply(next!)
    } catch { if (!controller.signal.aborted) setMessage('No se pudo verificar la ficha.') }
    finally { if (job.current === controller) job.current = undefined }
  }
  return <section className="ai-answer">
    <p>Preferencia confirmada el {new Date(item.confirmed).toLocaleDateString('es-ES')} · {item.taxId}</p>
    <button type="button" className="prefs-btn" onClick={accept}>Aplicar preferencia · {summary}</button>
    {message && <p role="status">{message}</p>}
  </section>
}

// A corrected name may be useful in future searches. Never infer the alias
// from the transcript or copy a proposal's prices into persistent settings.
export function RememberAlias({ profileId, currency, draft }: {
  profileId: string; currency: string; draft: Proposal['draft']
}) {
  const prefs = useMemory(profileId)
  const [alias, setAlias] = useState('')
  const [open, toggle] = useState(false)
  const [error, fail] = useState('')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [draft, prefs])
  if (!prefs.enabled || !draft.sourceTaxId || prefs.rules.some(r => identityKey(r.taxId) === identityKey(draft.sourceTaxId!))) return null
  async function save() {
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    try {
      const clients = await readList(profileId, '/clients', controller.signal)
      if (controller.signal.aborted) return
      const matches = matchingDraftClients(clients, profileId, draft)
      const client = matches[0]
      if (matches.length !== 1 || !client.id || identityKey(client.name) !== identityKey(draft.cliente)) {
        throw Error('Revisa la identidad del cliente antes de recordar el alias.')
      }
      if (JSON.stringify(prefs) !== JSON.stringify(memory(profileId))) throw Error('La memoria ha cambiado.')
      if (clients.some(c => c.id !== client.id &&
        [c.name, c.taxId, c.email || ''].some(name => aliasKey(name) === aliasKey(alias)))) throw Error('Ese alias identifica a otra ficha.')
      storeMemory({ ...prefs, rules: [...prefs.rules, { clientId: client.id, taxId: client.taxId,
        alias, currency, confirmed: Date.now(), concept: '', price: null, days: null, unit: 'hours' }] })
      toggle(false)
    } catch (reason) { if (!controller.signal.aborted) fail(reason instanceof Error ? reason.message : 'No se pudo guardar.') }
  }
  if (!open) return <button type="button" className="prefs-btn" onClick={() => toggle(true)}>Recordar alias</button>
  return <div className="ai-actions">
    <label>Alias de {draft.cliente}
      <input maxLength={80} value={alias} onChange={e => { job.current?.abort(); setAlias(e.target.value) }} />
    </label>
    <button className="prefs-btn" type="button" disabled={aliasKey(alias).length < 3} onClick={save}>Confirmar alias en este perfil</button>
    <button className="prefs-btn" type="button" onClick={() => { job.current?.abort(); toggle(false) }}>Cancelar</button>
    {error && <span role="alert">{error}</span>}
  </div>
}
