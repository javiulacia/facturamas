import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, FileKey2, KeyRound, ShieldCheck, Unlink } from 'lucide-react'
import { guidance, sede } from './calendar'
import { issue, localStatus, networkStatus, type HaciendaBridge, type IdentityAction, type IdentityView } from './identity'

const stamp = (value: string) => new Date(value).toLocaleString('es-ES')
const matches = {
  mismatch: 'El NIF del perfil no coincide con los identificadores del certificado. Revisa la selección.',
  unknown: 'No se ha podido comparar el NIF del perfil y el del certificado.',
  holder: 'El NIF del titular coincide con el perfil.',
  represented: 'El NIF de la entidad coincide con el perfil.',
}

function useIdentity(api: HaciendaBridge, profile: string) {
  const [view, setView] = useState<IdentityView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const serial = useRef(0)

  const request = useCallback(async (action: IdentityAction | 'inspect', revision?: string) => {
    const n = ++serial.current
    setBusy(true)
    setError('')
    setView(current => action === 'inspect' || !current ? undefined : { ...current, results: undefined })
    try {
      const result = action === 'inspect' ? await api.inspect(profile) : await api[action](profile, revision!)
      if (n !== serial.current) return
      if ('error' in result) {
        if (result.error === 'stale' || result.error === 'session') setView(undefined)
        setError(issue(result.error))
      } else setView(result)
    } catch {
      if (n === serial.current) setError(issue('unavailable'))
    } finally { if (n === serial.current) setBusy(false) }
  }, [api, profile])

  useEffect(() => {
    // Defer until the workspace router has committed /settings. React strict
    // mode may mount twice. Never run the network probe on mount or unlock.
    const refresh = () => { void request('inspect') }
    const timer = window.setTimeout(refresh, 0)
    const lock = window.invoicesDesktop?.security?.onLock(() => {
      serial.current++
      setView(undefined)
      setBusy(false)
      setError('')
    })
    window.addEventListener('facturamas:unlocked', refresh)
    return () => {
      serial.current++
      clearTimeout(timer)
      lock?.()
      window.removeEventListener('facturamas:unlocked', refresh)
      api.leave()
    }
  }, [api, request])
  return { view, busy, error, request }
}

function Identity({ api, id }: { api: HaciendaBridge; id: string }) {
  const { view, busy, error, request } = useIdentity(api, id)
  const [manual, setManual] = useState('')
  const cert = view?.certificate
  const result = view?.results
  const act = (action: IdentityAction | 'inspect') => {
    if (action === 'unlink' && !window.confirm('¿Desvincular el certificado de este perfil? Se conservará en el Llavero.')) return
    setManual('')
    void request(action, view?.revision)
  }
  return <>
    <p>La vinculación es exclusiva de este perfil y de este Mac. Importar añade una identidad al Llavero local y pide tu confirmación.</p>
    {cert && <dl className="tax-certificate">
      <dt>Titular</dt><dd>{cert.holder} {cert.taxId}</dd>
      <dt>Representada</dt><dd>{cert.represented ?? 'Sin identificar'} {cert.representedTaxId}</dd>
      <dt>Emisor</dt><dd>{cert.issuer}</dd>
      <dt>Caducidad</dt><dd>{stamp(cert.expiresAt)}</dd>
      <dt>Estado</dt><dd>{cert.status === 'valid' ? 'En período de vigencia' : cert.status === 'expired' ? 'Caducado' : 'Aún no vigente'}</dd>
    </dl>}
    {cert && <p className={cert.match === 'mismatch' ? 'prefs-warning' : ''}>
      {matches[cert.match]} Las facultades de representación quedan sin verificar.
    </p>}
    {view && !view.linked && <p>Sin certificado vinculado.</p>}
    {view?.problem && <p role="alert">{issue(view.problem)}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="prefs-actions">
      <button type="button" className="prefs-btn" disabled={busy || !view} onClick={() => act('select')}>
        <KeyRound />Seleccionar del Llavero</button>
      <button type="button" className="prefs-btn" disabled={busy || !view} onClick={() => act('import')}>
        <FileKey2 />Importar .p12 o .pfx</button>
      {view?.linked && <button type="button" className="prefs-btn" disabled={busy} onClick={() => act('unlink')}>
        <Unlink />Desvincular</button>}
      {(!view || view.problem) && !busy && <button type="button" className="prefs-btn" onClick={() => act('inspect')}>Actualizar certificado</button>}
    </div>
    <hr />
    <h2><ShieldCheck />Acceso a la AEAT</h2>
    <p>{cert ? <>Se comprobará la vigencia y confianza local de <strong>{cert.holder} {cert.taxId}</strong>.
      El Llavero puede pedir permiso para probar la clave con un reto aleatorio local. No se firman documentos. </>
      : 'Sin identidad disponible solo se puede comprobar la conexión pública. '}
      La consulta HTTPS a la sede se hace sin enviar el certificado ni información fiscal.</p>
    <div className="prefs-actions">
      <button type="button" className="prefs-btn primary" disabled={busy || !view || (view.linked && !cert)}
        onClick={() => act('check')}>Probar conexión con la AEAT</button>
      {busy && <span role="status">Comprobando…</span>}
    </div>
    {result && <ol className="tax-checks" aria-live="polite">
      <li><b>Certificado local</b> · {stamp(result.local.at)}
        <p>{localStatus(result.local.code)} Revocación sin comprobar.</p></li>
      <li><b>Conectividad</b> · {stamp(result.network.at)}
        <p>{networkStatus(result.network.code)}</p></li>
      <li><b>Identificación ante la AEAT</b> · {stamp(result.identity.at)}
        <p>Autenticación pendiente de comprobación manual. Comprueba el perfil y la identidad en el navegador.</p>
        {cert && <label><input type="checkbox" checked={manual === view.revision} onChange={e => setManual(e.target.checked ? view.revision : '')} />
          {' '}He comprobado personalmente el acceso con esta identidad.</label>}
        {manual === view.revision && <p>Confirmación tuya para esta prueba. Sin verificación automática.</p>}
      </li>
    </ol>}
  </>
}

export function IdentityPanel({ id }: { id: string }) {
  const api = window.invoicesDesktop?.hacienda
  return <section className="prefs-panel tax-identity" aria-label="Certificado digital y acceso a la AEAT" tabIndex={-1}>
    <h2><FileKey2 />Certificado digital</h2>
    {api ? <Identity key={id} api={api} id={id} /> : <p>La vinculación con el Llavero está disponible en la aplicación para macOS.</p>}
    <hr />
    <h2>Contrastar con el censo</h2>
    <p>Elige en el navegador el mismo certificado y verifica el NIF del contribuyente. Entra en <strong>Área personal → Mis datos censales → Mis obligaciones</strong>.
      Revisa la periodicidad y el estado. Registra tu comprobación en «Por qué» de cada fila del calendario.</p>
    <div className="tax-links">
      <a href={sede} target="_blank" rel="noreferrer">Abrir la sede para verificar el acceso <ArrowUpRight /></a>
      <a href={guidance} target="_blank" rel="noreferrer">Guía de la AEAT <ArrowUpRight /></a>
    </div>
  </section>
}
