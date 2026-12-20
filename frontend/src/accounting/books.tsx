import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { Profile } from '../types'
import { useRead } from '../hooks/useRead'
import { apiClient, apiError } from '../services/api'
import { useTabStatus } from '../workspace/refresh'
import LoadError from '../components/LoadError'
import { asSnapshot, type Operation, type Snapshot } from './model'

interface Workspace {
  data: Snapshot
  profile: Profile
  busy: boolean
  change: () => void
  submit: (operation: Operation, target?: string) => Promise<boolean>
}
const Context = createContext<Workspace | null>(null)
export function useBooks() {
  const state = useContext(Context)
  if (!state) throw Error('Se necesita un perfil contable.')
  return state
}

export function Books({ profile, title, setup, embedded = false, children }: {
  profile: Profile; title: string; setup: boolean; embedded?: boolean; children: ReactNode
}) {
  const profileId = profile.id!
  const navigate = useNavigate()
  const [data, setData] = useState<Snapshot>()
  const [revision, edit] = useState<number>()
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const [saving, save] = useState(false)
  const [uncertain, verify] = useState(false)
  const request = useRef<{ payload: string; requestId: string }>()
  const locked = useRef(false)
  const feedback = useRef<HTMLDivElement>(null)
  const read = useCallback(async (signal: AbortSignal) => {
    const result = await apiClient.get<Snapshot>('/accounting', { signal, headers: { 'X-Profile-Id': profileId } })
    return asSnapshot(result.data)
  }, [profileId])
  const apply = useCallback((snapshot: Snapshot) => { setData(snapshot); verify(false) }, [])
  const { status, reload } = useRead(read, apply, !saving)
  useTabStatus(revision !== undefined || saving)
  if (!data) return status === 'failed' ? <LoadError name="la contabilidad de este perfil" retry={reload} />
    : <p role="status">Cargando la contabilidad…</p>

  const stale = revision !== undefined && revision !== data.revision
  const busy = saving || stale || uncertain || status !== 'ready'
  const change = () => {
    if (revision === undefined) edit(data.revision)
    notify('')
  }
  async function submit(operation: Operation, target?: string) {
    if (locked.current || busy || !data) return false
    locked.current = true
    save(true)
    fail('')
    notify('')
    try {
      // A retry after a lost response must refer to the same operation.
      const body = { ...operation, revision: data.revision }
      const payload = JSON.stringify(body)
      if (request.current?.payload !== payload) request.current = { payload, requestId: crypto.randomUUID() }
      const result = await apiClient.post<Snapshot>('/accounting', {
        ...body, requestId: request.current.requestId,
      }, { headers: { 'X-Profile-Id': profileId } })
      apply(asSnapshot(result.data))
      request.current = undefined
      edit(undefined)
      // Keep other settings drafts mounted when activation opens the accounting review.
      if (target) navigate(target, { replace: !embedded })
      else notify('Cambios guardados en ' + profile.name + '.')
      return true
    } catch (reason) {
      fail(apiError(reason, 'No se pudo confirmar la operación. Actualiza los datos y comprueba el resultado.'))
      // Fetch the latest revision before allowing any further write.
      verify(true)
      await reload()
      feedback.current?.scrollIntoView?.({ block: 'nearest' })
      return false
    } finally {
      locked.current = false
      save(false)
    }
  }

  return <Context.Provider value={{ data, profile, submit, busy, change }}>
    <article className="accounts-page" aria-label={embedded ? title : undefined}>
      <header className="ac-row">
        <div className="ac-grow">{!embedded && <h1>{title}</h1>}
          <p>{embedded ? 'NIF ' : profile.name + ' · '}{profile.taxId}{data.config?.activity && ' · ' + data.config.activity}</p>
        </div>
        <div className="ac-actions ac-screen">
          {!setup && data.config && <Link to="/accounting-setup">Configuración contable</Link>}
          <button type="button" className="ac-button" disabled={saving || status === 'loading'}
            onClick={() => { notify(''); fail(''); void reload() }}><RefreshCw />Actualizar</button>
        </div>
      </header>
      <div ref={feedback} className="ac-feedback ac-screen">
        {error && <p className="ac-warning" role="alert">{error}</p>}
        {status === 'failed' && <LoadError name="los datos actuales" retry={reload} />}
        {message && <p className="ac-success" role="status">{message}</p>}
        {stale && <div className="ac-warning ac-row" role="alert">
          <span className="ac-grow">La contabilidad ha cambiado desde que empezaste. Revisa los datos del borrador antes de guardar.</span>
          <button type="button" className="ac-button" onClick={() => edit(data.revision)}>He revisado los cambios</button>
        </div>}
      </div>
      {setup || data.config ? children : <section className="ac-box">
        <h2>Activa la contabilidad para {profile.name}</h2>
        <p>Elige la actividad, la fecha de inicio y la cuenta bancaria. Después podrás revisar facturas, gastos y movimientos de este perfil.</p>
        <Link className="ac-button primary" to="/accounting-setup">Configurar contabilidad <ArrowRight /></Link>
      </section>}
    </article>
  </Context.Provider>
}
