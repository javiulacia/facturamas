import { useContext, useEffect, useRef, useState } from 'react'
import { CalendarClock, Cloud, CloudUpload, Folder, RefreshCw } from 'lucide-react'
import type { BackupConfig, BackupState } from '../types/backup'
import { TabContext } from '../workspace/refresh'

const weekdays = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const format = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' })

function configOf({ enabled, frequency, time, weekday, day, folder }: BackupConfig): BackupConfig {
  return { enabled, frequency, time, weekday, day, folder }
}

interface Props {
  profileId: string
  visible: boolean
  onDirty: (dirty: boolean) => void
}

export default function CloudSchedule({ profileId, visible, onDirty }: Props) {
  const api = window.invoicesDesktop?.backups
  const mas = import.meta.env.VITE_MAC_APP_STORE === '1'
  const { active } = useContext(TabContext)
  const [state, setState] = useState<BackupState>()
  const [draft, setDraft] = useState<BackupConfig>()
  const [available, setAvailable] = useState(false)
  const [selection, setSelection] = useState<string>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [message, setMessage] = useState('')
  const revision = useRef(0)
  const config = draft ?? state
  const dirty = !!state && !!draft && (!!selection || JSON.stringify(configOf(state)) !== JSON.stringify(draft))
  const ready = available || !!selection
  const running = !!busy || !!state?.running
  const pending = state?.nextRun && state.nextRun <= Date.now()
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  async function request(action: 'status' | 'refresh' | 'save' | 'choose' | 'run') {
    if (!api) return
    const seq = ++revision.current
    if (action !== 'status') {
      setBusy(action)
      setMessage('')
      setError('')
    }
    try {
      if (action === 'choose') {
        const result = await api.choose(profileId)
        if (seq !== revision.current) return
        if ('error' in result) throw Error(result.error)
        if (result.folder !== null) {
          setSelection(result.selection)
          change({ folder: result.folder })
        }
        return
      }
      const result = action === 'save' ? await api.save(profileId, configOf(config!), selection)
        : action === 'run' ? await api.run(profileId) : await api.status(profileId, action === 'refresh')
      if (seq !== revision.current) return
      if ('error' in result) throw Error(result.error)
      setState(result.state)
      setAvailable(result.available)
      setStatusError('')
      if (action === 'save') {
        setDraft(undefined)
        setSelection(undefined)
        setMessage(result.state.enabled ? 'Programación guardada.' : 'Preferencias guardadas. Programación desactivada.')
      }
      if (action === 'run' && !result.state.error) setMessage('Copia guardada en la carpeta de iCloud Drive.')
    } catch (reason) {
      if (seq === revision.current) {
        const notify = action === 'status' ? setStatusError : setError
        notify(reason instanceof Error ? reason.message : 'No se pudo acceder a las copias.')
      }
    } finally {
      if (action !== 'status') setBusy('')
    }
  }

  useEffect(() => {
    if (!api || !visible || !active || busy) return
    void request('status')
    const timer = setInterval(() => void request('status'), 15_000)
    return () => clearInterval(timer)
  }, [active, visible, busy, profileId])

  function change(patch: Partial<BackupConfig>) {
    setDraft({ ...configOf(config!), ...patch })
    setError('')
    setMessage('')
  }

  return <section className="prefs-panel prefs-cloud">
    <div className="prefs-row">
      <h2><Cloud />iCloud Drive</h2>
      {api && <button type="button" className="prefs-link" title="Comprobar disponibilidad"
        aria-label="Comprobar disponibilidad de iCloud Drive" disabled={running} onClick={() => request('refresh')}>
        <RefreshCw size={15} />{!state ? 'Comprobar' : selection ? 'Pendiente de guardar' : available ? 'Disponible' : mas ? 'Sin acceso' : 'No disponible'}
      </button>}
    </div>
    {!api && <p>La programación en iCloud Drive está disponible en la aplicación para Mac.</p>}
    {api && !state && !error && !statusError && <p>Comprobando iCloud Drive…</p>}
    {state && config && <form onSubmit={event => { event.preventDefault(); if (dirty && !running) void request('save') }}>
      <div className="prefs-row prefs-toggle">
        <label><input type="checkbox" role="switch" checked={config.enabled}
          disabled={running || (!ready && !config.enabled)} onChange={event => change({ enabled: event.target.checked })} />
          <span />Programar copias</label>
        {state.running && <span role="status">Creando copia…</span>}
      </div>
      {!ready && (mas
        ? <p>Elige una carpeta en iCloud Drive y guarda la programación para autorizar las copias de este perfil.</p>
        : <p className="prefs-warning">Comprueba que iCloud Drive está activo en este Mac y que Facturamas tiene acceso a la carpeta.</p>)}
      <fieldset disabled={running || (!mas && !available)} className="prefs-schedule">
        {config.enabled && <>
          <div className="prefs-grid">
            <label>Frecuencia
              <select value={config.frequency} onChange={e => change({ frequency: e.target.value as BackupConfig['frequency'] })}>
                <option value="daily">Diaria</option>
                <option value="weekly">Semanal</option>
                <option value="monthly">Mensual</option>
              </select>
            </label>
            {config.frequency === 'weekly' && <label>Día de la semana
              <select value={config.weekday} onChange={e => change({ weekday: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 0].map(day => <option value={day} key={day}>{weekdays[day]}</option>)}
              </select>
            </label>}
            {config.frequency === 'monthly' && <label>Día del mes
              <select value={config.day} onChange={e => change({ day: Number(e.target.value) })}>
                {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
            </label>}
            <label>Hora local
              <input type="time" required value={config.time} onChange={e => change({ time: e.target.value })} />
            </label>
          </div>
          {config.frequency === 'monthly' && config.day > 28 && <p>En los meses más cortos se hará el último día.</p>}
        </>}
        <div className="prefs-folder">
          <span>Carpeta de destino</span>
          <div className="prefs-row">
            <span><Folder size={16} />{mas && !ready ? 'Elige una carpeta' : 'iCloud Drive' + (config.folder && ' / ' + config.folder)}</span>
            <button type="button" className="prefs-btn" onClick={() => request('choose')}>Elegir carpeta</button>
          </div>
          <p>Subcarpeta exclusiva de este perfil · Perfil-{profileId}</p>
        </div>
      </fieldset>
      <p>Si se pasa la hora, se hará una sola copia al volver a abrir o desbloquear Facturamas.</p>
      <dl>
        <div><dt>Próxima copia</dt><dd>{state.nextRun ? (pending ? 'Pendiente · ' : '') + format.format(state.nextRun) : 'Sin programar'}</dd></div>
        <div><dt>Última copia</dt><dd>{state.lastSuccess ? format.format(state.lastSuccess) : 'Todavía no hay copias'}</dd></div>
      </dl>
      {state.lastFile && <p className="prefs-file">{state.lastFile}</p>}
      {state.error && <p className="prefs-warning" role="alert">{state.error} {pending ? 'Se volverá a intentar automáticamente.' : ''}</p>}
      <div className="prefs-actions">
        <button type="submit" className="prefs-btn primary" disabled={!dirty || running || (!ready && config.enabled)}>
          <CalendarClock />{busy === 'save' ? 'Guardando…' : 'Guardar programación'}
        </button>
        {dirty ? <button className="prefs-btn" type="button" disabled={running} onClick={() => { setDraft(undefined); setSelection(undefined); setError('') }}>Descartar</button>
          : <button className="prefs-btn" type="button" disabled={running || !available} onClick={() => request('run')}>
            <CloudUpload />{busy === 'run' ? 'Creando…' : 'Hacer copia ahora'}
          </button>}
      </div>
      <p className="prefs-footnote">Cada copia se guarda como archivo JSON sin cifrado adicional. macOS gestiona la sincronización con iCloud.</p>
    </form>}
    {(error || statusError) && <p className="prefs-warning" role="alert">{error || statusError}</p>}
    {message && !state?.error && <p className="prefs-success" role="status">{message}</p>}
  </section>
}
