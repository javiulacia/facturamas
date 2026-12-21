import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Fingerprint, Hash, KeyRound, LockKeyhole, Monitor, Save, ShieldCheck } from 'lucide-react'
import { useRead } from '../hooks/useRead'
import type { SecurityBridge, SecurityView } from '../types/security'
import './security.css'

interface Props {
  api: SecurityBridge
  visible: boolean
  onDirty: (dirty: boolean) => void
}

type Preferences = Omit<SecurityView, 'touchID'>

function preferences({ method, onStartup, autoLock, minutes, onSystemLock, revision }: SecurityView): Preferences {
  return { method, onStartup, autoLock, minutes, onSystemLock, revision }
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <div className="prefs-toggle">
    <label>
      <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} />
      <span />{label}
    </label>
  </div>
}

export default function SecuritySettings({ api, visible, onDirty }: Props) {
  const [stored, setStored] = useState<SecurityView>()
  const [draft, setDraft] = useState<Preferences>()
  const [replaceSecret, setReplaceSecret] = useState(false)
  const [busy, setBusy] = useState<'save' | 'lock'>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [invalid, setInvalid] = useState<'secret' | 'repeat'>()
  const secret = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const revision = useRef(-1)
  const id = useId()
  const dirty = replaceSecret || !!(draft && stored && (
    draft.method !== stored.method || draft.onStartup !== stored.onStartup ||
    draft.autoLock !== stored.autoLock || draft.minutes !== stored.minutes ||
    draft.onSystemLock !== stored.onSystemLock
  ))
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  // Keep the secret out of React state, including in an inactive workspace tab.
  const wipe = useCallback(() => {
    if (secret.current) secret.current.value = ''
    if (repeat.current) repeat.current.value = ''
  }, [])

  const conceal = useCallback(() => {
    if (!secret.current?.value && !repeat.current?.value) return
    wipe()
    setInvalid(undefined)
    setError('')
    setMessage('Por seguridad, vuelve a introducir y confirmar el PIN o la contraseña.')
  }, [wipe])

  useLayoutEffect(() => { if (!visible) conceal() }, [visible, conceal])
  useLayoutEffect(() => {
    const off = api.onLock(conceal)
    const hide = () => { if (document.hidden) conceal() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', conceal)
    return () => {
      wipe()
      off()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', conceal)
    }
  }, [api, conceal, wipe])

  const clearFeedback = useCallback(() => {
    setInvalid(undefined)
    setError('')
    setMessage('')
  }, [])

  const reset = useCallback(() => {
    wipe()
    setDraft(undefined)
    setReplaceSecret(false)
    clearFeedback()
  }, [wipe, clearFeedback])

  const receive = useCallback((view: SecurityView) => {
    if (view.revision < revision.current) return false
    if (view.revision !== revision.current) {
      reset()
      if (revision.current >= 0) setMessage('Se han actualizado los ajustes de seguridad de este Mac.')
      revision.current = view.revision
    }
    setStored(view)
    return true
  }, [reset])

  useEffect(() => api.onChange(receive), [api, receive])
  const read = useCallback(() => api.get(), [api])
  const { status, reload } = useRead(read, receive, false)
  // A shorter timeout chosen in the Mac menu can lock the window before it receives the change.
  useEffect(() => {
    window.addEventListener('facturamas:unlocked', reload)
    return () => window.removeEventListener('facturamas:unlocked', reload)
  }, [reload])

  if (!stored) return status === 'failed' ? <div className="prefs-actions">
    <p role="alert" className="prefs-warning">No se pudo leer la configuración de seguridad.</p>
    <button className="prefs-btn" onClick={reload}>Reintentar</button>
  </div> : <p role="status">Cargando la seguridad de este Mac…</p>

  const config = draft ?? preferences(stored)
  const pin = config.method === 'pin'
  const needsSecret = config.method !== 'macos' && (replaceSecret || config.method !== stored.method)
  const methods = [
    { key: 'macos', Icon: stored.touchID ? Fingerprint : Monitor,
      name: stored.touchID ? 'Touch ID' : 'Contraseña de macOS',
      hint: stored.touchID ? 'Usa tu huella o la contraseña del Mac.' : 'Touch ID no está disponible en este Mac.' },
    { key: 'pin', Icon: Hash, name: 'PIN de Facturamas', hint: 'Entre 6 y 12 dígitos.' },
    { key: 'password', Icon: KeyRound, name: 'Contraseña de Facturamas', hint: 'Entre 10 y 128 caracteres.' },
  ] as const

  function change(patch: Partial<Preferences>) {
    if (patch.method) {
      wipe()
      setReplaceSecret(false)
    }
    clearFeedback()
    setDraft({ ...config, ...patch })
  }

  function validate() {
    const value = secret.current?.value ?? ''
    const length = value.length > 256 ? value.length : Array.from(value).length
    if (pin ? !/^[0-9]{6,12}$/.test(value) : !value.trim() || length < 10 || length > 128) {
      setInvalid('secret')
      setError(pin ? 'Escribe un PIN de 6 a 12 dígitos.' : 'Usa entre 10 y 128 caracteres. La contraseña no puede contener solo espacios.')
      secret.current?.focus()
      return false
    }
    if (value !== repeat.current?.value) {
      setInvalid('repeat')
      setError(pin ? 'Los PIN no coinciden.' : 'Las contraseñas no coinciden.')
      repeat.current?.focus()
      return false
    }
    return true
  }

  async function save() {
    if (!dirty || busy || !visible) return
    clearFeedback()
    if (needsSecret && !validate()) return
    setBusy('save')
    try {
      const result = api.save(needsSecret ? { ...config, secret: secret.current!.value } : config)
      wipe()
      if (receive(await result)) {
        reset()
        setMessage('Configuración de seguridad guardada.')
      }
    } catch (reason) {
      wipe()
      setError(reason instanceof Error ? reason.message : 'No se pudieron guardar los ajustes de seguridad.')
    } finally { setBusy(undefined) }
  }

  async function lock() {
    setBusy('lock')
    conceal()
    try {
      await api.lock()
    } catch {
      setError('No se pudo bloquear Facturamas. Vuelve a intentarlo.')
    } finally { setBusy(undefined) }
  }

  return <form className="prefs-security" noValidate onSubmit={event => { event.preventDefault(); void save() }}>
    <fieldset className="prefs-columns" disabled={!!busy}>
      <section className="prefs-panel">
        <h2><LockKeyhole />Cuándo bloquear</h2>
        <Toggle label="Pedir desbloqueo al iniciar Facturamas" checked={config.onStartup}
          onChange={onStartup => change({ onStartup })} />
        <p>{config.onStartup ? 'Al abrir la aplicación se pedirá el método elegido.'
          : 'Se abrirá directamente, salvo si quedó bloqueada o se cerró de forma inesperada.'}</p>
        <Toggle label="Bloquear por inactividad" checked={config.autoLock} onChange={autoLock => change({ autoLock })} />
        {config.autoLock && <label className="prefs-row security-delay">Tiempo de inactividad
          <select value={config.minutes} onChange={event => change({ minutes: Number(event.target.value) })}>
            {[1, 5, 10, 15, 30, 60].map(minutes =>
              <option key={minutes} value={minutes}>{minutes} {minutes === 1 ? 'minuto' : 'minutos'}</option>)}
          </select>
        </label>}
        <Toggle label="Bloquear al suspender el Mac o bloquear la pantalla" checked={config.onSystemLock}
          onChange={onSystemLock => change({ onSystemLock })} />
        <p>Al cambiar de usuario de macOS, Facturamas siempre se bloquea.</p>
        {!config.autoLock && !config.onSystemLock && <p className="security-notice" role="note">
          Con estos ajustes, recuerda bloquear Facturamas manualmente antes de dejar el Mac.
        </p>}
        <div className="prefs-row security-manual">
          <span>Método actual · <strong>{methods.find(item => stored.method === item.key)?.name}</strong></span>
          <button type="button" className="prefs-btn" onClick={lock}><LockKeyhole />Bloquear ahora</button>
        </div>
      </section>
      <section className="prefs-panel">
        <h2 id={id + '-method'}><ShieldCheck />Cómo desbloquear</h2>
        <div className="security-methods" role="radiogroup" aria-labelledby={id + '-method'}>
          {methods.map(({ key, Icon, name, hint }) => <label key={key}>
            <Icon />
            <span>{name}<small id={id + key}>{hint}</small></span>
            <input type="radio" name="unlock" value={key} aria-label={name} aria-describedby={id + key}
              checked={config.method === key} onChange={() => change({ method: key })} />
          </label>)}
        </div>
        {config.method !== 'macos' && config.method === stored.method &&
          <button type="button" className="prefs-link" onClick={() => { wipe(); clearFeedback(); setReplaceSecret(!replaceSecret) }}>
            {replaceSecret ? 'Cancelar cambio' : pin ? 'Cambiar PIN' : 'Cambiar contraseña'}
          </button>}
        {needsSecret && <div className="prefs-grid pairs">
          <label>{pin ? 'Nuevo PIN' : 'Nueva contraseña'}
            <input ref={secret} type="password" autoComplete="new-password" inputMode={pin ? 'numeric' : 'text'}
              aria-invalid={invalid === 'secret'} aria-describedby={invalid === 'secret' ? id + '-error' : id + config.method}
              onChange={clearFeedback} />
          </label>
          <label>{pin ? 'Confirmar PIN' : 'Confirmar contraseña'}
            <input ref={repeat} type="password" autoComplete="new-password" inputMode={pin ? 'numeric' : 'text'}
              aria-invalid={invalid === 'repeat'} aria-describedby={invalid === 'repeat' ? id + '-error' : undefined}
              onChange={clearFeedback} />
          </label>
        </div>}
        <p>macOS te pedirá confirmación al guardar. Si olvidas tu PIN o contraseña, podrás recuperar el acceso con macOS.</p>
      </section>
    </fieldset>
    <div className="prefs-actions end">
      {error ? <p id={id + '-error'} className="prefs-warning" role="alert">{error}</p>
        : <p role="status" className={dirty ? '' : 'prefs-success'}>{message || (dirty ? 'Cambios sin guardar' : '')}</p>}
      <button type="button" className="prefs-btn" disabled={!!busy || !dirty} onClick={reset}>Descartar cambios</button>
      <button type="submit" className="prefs-btn primary" disabled={!!busy || !dirty}>
        <Save />{busy === 'save' ? 'Confirmando con macOS…' : 'Guardar seguridad'}
      </button>
    </div>
  </form>
}
