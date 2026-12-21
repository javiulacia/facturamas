import { clearMemory } from '../assistant/preferences'
import { useRef, useState, type ChangeEvent } from 'react'
import { Download, FileDown, FileUp, RotateCcw } from 'lucide-react'
import { isAxiosError } from 'axios'
import { apiError, profilesAPI, settingsAPI } from '../services/api'
import type { Profile } from '../types'

function failure(error: unknown) {
  if (isAxiosError(error)) return apiError(error, 'No se pudo completar la operación. Comprueba el estado de la copia.')
  if (error instanceof SyntaxError) return 'El archivo no contiene un JSON válido.'
  return error instanceof Error ? error.message : 'No se pudo procesar la copia.'
}

type Props = { profile: Profile; onBack?: never } | { profile?: never; onBack: () => void }

export default function ManualBackups({ profile, onBack }: Props) {
  const [busy, setBusy] = useState('')
  const [pause, setPause] = useState(true)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  async function download() {
    if (!profile?.id) return
    setBusy('export')
    setError('')
    try {
      const result = await settingsAPI.exportBackup(profile.id)
      if (result.headers['x-facturamas-profile-id'] !== profile.id || result.headers['x-facturamas-backup-version'] !== '5') {
        throw Error('No se pudo verificar la versión de la copia o el perfil de origen.')
      }
      if (!input.current || !result.data.size || !result.data.type.startsWith('application/json')) {
        throw Error('El servicio no devolvió un archivo JSON válido.')
      }
      const url = URL.createObjectURL(result.data)
      const link = document.createElement('a')
      const name = profile.name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60).replace(/^-|-$/g, '')
      link.href = url
      link.download = ['Facturamas', name || 'Perfil', new Date().toISOString().replace(/:/g, '-')].join('-') + '.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (reason) { setError(failure(reason)) } finally { setBusy('') }
  }

  async function restore(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy('import')
    setError('')
    try {
      const backup = JSON.parse(await file.text())
      if (!Array.isArray(backup?.profiles) || !backup.profiles.length) throw Error('No se han encontrado perfiles en esta copia.')
      if (![1, 2, 3, 4, 5].includes(backup.version) || (backup.scope === 'profile' && backup.version < 4)) {
        throw Error('Versión de copia incompatible. Se admiten las versiones 1 a 5.')
      }
      if (backup.version === 5 ? !Array.isArray(backup.accountingEvents) : backup.accountingEvents?.length) {
        throw Error('El historial contable no corresponde a la versión de esta copia.')
      }
      let target: string | undefined
      let action: string
      if (backup.scope === 'profile') {
        const saved = backup.profiles[0] as Profile
        if (backup.profiles.length !== 1 || !saved?.id || saved.id !== backup.profileId) throw Error('El perfil de la copia no es válido.')
        target = saved.id
        if (!profile || target !== profile.id) {
          const { data } = await profilesAPI.listProfiles()
          const other = data.find((item: Profile) => item.id === target)
          if (other) throw Error('Esta copia pertenece a «' + other.name + '». Selecciona ese perfil para restaurarla.')
          action = 'Se recuperará «' + saved.name + '» como perfil independiente.'
        } else {
          action = 'Se sustituirán los datos de «' + profile.name + '» por los de esta copia. Se conservarán los demás perfiles.'
        }
      } else {
        if (backup.scope || backup.profileId) throw Error('No se reconoce el tipo de copia.')
        if (!profile && (await profilesAPI.listProfiles()).data.length !== 0) {
          throw Error('Ya existen perfiles. Vuelve a abrir la aplicación para restaurar la copia desde Configuración.')
        }
        action = 'Esta es una copia general. Se reemplazarán TODOS los perfiles y sus datos, incluidos los que no figuren en el archivo.'
      }
      const counts = [
        ['profiles', 'perfiles'], ['clients', 'clientes'], ['contacts', 'contactos'], ['invoices', 'facturas'],
        ['budgets', 'presupuestos'], ['schedules', 'programaciones'], ['expenses', 'gastos'],
        ['bankMovements', 'movimientos'], ['assets', 'adjuntos'], ['counters', 'contadores'], ['accountingEvents', 'hechos contables'],
      ].map(([key, label]) => (backup[key]?.length ?? 0) + ' ' + label).join(' · ')
      const warning = pause ? 'Las facturas programadas se importarán en pausa.' : 'Las programaciones activas pueden emitir facturas pendientes.'
      const version = backup.version === 5 ? 'Copia v5' : 'Copia antigua v' + backup.version + ' sin historial contable'
      if (!input.current || !window.confirm([file.name, version, action, counts, warning, 'Se borrarán las preferencias del asistente de los perfiles restaurados.', 'Se recargará la aplicación y se perderán los cambios sin guardar. ¿Restaurar?'].join('\n\n'))) return
      if (pause && Array.isArray(backup.schedules)) {
        backup.schedules.forEach((schedule: { active: boolean }) => { schedule.active = false })
      }
      await settingsAPI.importBackup(backup, target)
      const cleared = clearMemory(target)
      window.alert('Copia restaurada. ' + counts + (cleared ? '' : ' Revisa la memoria del asistente. No se pudo borrar.'))
      window.location.reload()
    } catch (reason) { setError(failure(reason)) } finally { setBusy('') }
  }

  return <section className="prefs-panel">
    {profile && <>
      <h2><FileDown />Copia manual</h2>
      <p>Descarga una copia JSON v5 de <strong>{profile.name}</strong> con su historial contable, facturas, clientes, gastos y adjuntos disponibles.</p>
      <button className="prefs-btn" disabled={!!busy} onClick={download}>
        <Download />{busy === 'export' ? 'Preparando…' : 'Descargar copia del perfil'}
      </button>
      <hr />
    </>}
    <h2><RotateCcw />Restaurar una copia</h2>
    <p>Elige un archivo de tu Mac o de iCloud Drive. Podrás revisar su contenido antes de confirmar.</p>
    <label className="prefs-check">
      <input type="checkbox" checked={pause} onChange={event => setPause(event.target.checked)} />
      Pausar las facturas programadas al restaurar
    </label>
    <input type="file" ref={input} hidden accept="application/json,.json" onChange={restore} />
    <button className="prefs-btn" disabled={!!busy} onClick={() => input.current?.click()}>
      <FileUp />{busy === 'import' ? 'Restaurando…' : 'Seleccionar archivo JSON'}
    </button>
    <p className="prefs-footnote">Las copias generales sustituyen todos los perfiles. Las individuales solo restauran el de origen. Se rechazará cualquier copia que elimine o altere el historial contable existente o haga retroceder la numeración de facturas.</p>
    {error && <p className="prefs-warning" role="alert">{error}</p>}
    {onBack && <button className="prefs-link" disabled={!!busy} onClick={onBack}>Volver a crear un perfil</button>}
  </section>
}
