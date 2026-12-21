import { MemorySettings } from './MemorySettings'
import { ShieldCheck, Sparkles } from 'lucide-react'
import type { Profile } from '../types'
import { setEnabled, useAvailability, useEnabled } from './model'

export function AssistantSettings({ profile }: { profile: Profile }) {
  const id = profile.id!
  const enabled = useEnabled(id)
  const { status, refresh } = useAvailability()
  return <section className="prefs-panel">
    <h2><Sparkles />Apple Intelligence</h2>
    <p>La IA trabaja en este Mac con el texto que envías o el justificante que elijas en Gastos. Revisa cada propuesta antes de guardarla.</p>
    {window.invoicesDesktop?.assistant ? <>
      <label className="flex items-center gap-2"><input type="checkbox" disabled={!status?.available || (status.stale && !enabled)} checked={enabled}
        onChange={event => setEnabled(id, event.target.checked)} />Usar el asistente en {profile.name}</label>
      <Availability status={status} refresh={refresh} />
      <MemorySettings key={id} profile={profile} enabled={enabled} />
    </> : <p>Disponible en Facturamas para macOS con Apple Intelligence.</p>}
    <p>Requiere macOS 26 o posterior, Apple Intelligence activado y el modelo local descargado. Puedes seguir utilizando los formularios manuales.</p>
  </section>
}

export function Availability({ status, refresh }: ReturnType<typeof useAvailability>) {
  if (!status) return <p role="status">Comprobando el modelo local…</p>
  if (status.available && !status.stale) return <p className="flex items-center gap-2"><ShieldCheck size={16} />Modelo disponible en este Mac</p>
  if (status.stale) return <div role="status">No se pudo actualizar el estado del modelo. <button className="prefs-btn"
    onClick={refresh}>Volver a comprobar</button></div>
  return <div role="status"><p>{status.reason || 'Apple Intelligence no está disponible.'}</p>
    <button className="prefs-btn" onClick={refresh}>Volver a comprobar</button></div>
}
