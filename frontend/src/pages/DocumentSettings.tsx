import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import { Cloud, Folder, FolderOpen, HardDrive, Paperclip, RefreshCw, Save } from 'lucide-react'
import { useRead } from '../hooks/useRead'
import type { DocumentBridge, DocumentDestination, DocumentSettingsView } from '../types/documents'
import './document-settings.css'

interface Props {
  api: DocumentBridge
  profileId: string
  visible: boolean
  onDirty: (dirty: boolean) => void
}

interface Draft {
  destination: DocumentDestination
  choice?: { selection: string, folder: string }
}

function FolderPath({ path }: { path: string }) {
  // Let long paths wrap at folder boundaries while preserving the original text for copying.
  return <bdi dir="ltr">{path.split('/').map((part, i) =>
    <Fragment key={i}>{i > 0 && <>/<wbr /></>}{part}</Fragment>)}</bdi>
}

export default function DocumentSettings({ api, profileId, visible, onDirty }: Props) {
  const [stored, setStored] = useState<DocumentSettingsView>()
  const [draft, setDraft] = useState<Draft>()
  const [busy, setBusy] = useState<'choose' | 'save' | 'reveal'>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const revision = useRef(-1)
  const id = useId()
  const dirty = !!draft
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  const read = useCallback(() => api.get(profileId), [api, profileId])
  const receive = useCallback((view: DocumentSettingsView) => {
    if (view.revision < revision.current) return
    if (revision.current >= 0 && view.revision !== revision.current) {
      setDraft(undefined)
      setError('')
      setMessage('Se ha actualizado la ubicación de los justificantes de este perfil.')
    }
    revision.current = view.revision
    setStored(view)
  }, [])
  const { status, reload } = useRead(read, receive, false)
  useEffect(() => {
    // The native panel authorizes a folder for the current unlocked session only.
    function unlocked() {
      if (draft?.choice) {
        setDraft(undefined)
        setError('Vuelve a elegir la carpeta para autorizar el acceso tras el desbloqueo.')
      }
      void reload()
    }
    window.addEventListener('facturamas:unlocked', unlocked)
    return () => window.removeEventListener('facturamas:unlocked', unlocked)
  }, [draft, reload])

  const destination = draft?.destination ?? stored?.destination
  const cloud = destination === 'icloud'
  const unavailable = !stored?.cloudAvailable && !stored?.requiresSelection
  const blocked = cloud && unavailable
  const needsFolder = cloud && stored?.requiresSelection && dirty && !draft.choice
  const revoked = cloud && stored?.requiresSelection && !dirty && !stored.cloudAvailable
  const folder = draft ? draft.choice?.folder ?? stored?.defaultFolders[draft.destination] : stored?.folder
  const custom = draft ? !!draft.choice : stored?.custom

  function edit(next?: Draft) {
    setError('')
    setMessage('')
    setDraft(next)
  }

  function refresh() {
    setError('')
    setMessage('')
    void reload()
  }

  async function run(action: 'choose' | 'save' | 'reveal') {
    if (!stored || !destination || busy || !visible || status !== 'ready' || blocked) return
    setError('')
    setMessage('')
    setBusy(action)
    try {
      if (action === 'choose') {
        const choice = await api.choose(profileId, destination)
        if (choice) edit({ destination, choice })
      } else if (action === 'reveal') {
        await api.reveal(profileId)
      } else if (dirty && !needsFolder) {
        // Paths are display-only. The main process resolves the panel selection.
        const view = await api.save(profileId, {
          destination, revision: stored.revision,
          ...(draft.choice && { selection: draft.choice.selection }),
        })
        receive(view)
        edit()
        setMessage('Ubicación de los justificantes guardada.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo acceder a la carpeta de justificantes.')
    } finally { setBusy(undefined) }
  }

  return <section className="prefs-panel prefs-documents" aria-labelledby={id}>
    <h2 id={id}><Paperclip />Justificantes de gastos</h2>
    <p>Además de guardar el original en la base de datos, Facturamas copiará los PDF e imágenes de este perfil en la carpeta elegida.</p>
    {status === 'failed' ? <div className="prefs-actions">
      <p role="alert" className="prefs-warning">No se pudo consultar la ubicación de los justificantes.</p>
      <button type="button" className="prefs-btn" onClick={refresh}>Reintentar</button>
    </div> : !stored || !destination ? <p role="status">Consultando la ubicación…</p> :
      <form onSubmit={event => { event.preventDefault(); void run('save') }}>
        <fieldset disabled={!!busy || status === 'loading'}>
          <div className="documents-options" role="radiogroup" aria-label="Destino de los justificantes">
            <label>
              <HardDrive />Disco local
              <input type="radio" name="destination" value="local" checked={!cloud}
                onChange={() => edit(stored.destination === 'local' ? undefined : { destination: 'local' })} />
            </label>
            <label>
              <Cloud />iCloud Drive
              <input type="radio" name="destination" value="icloud" checked={cloud} disabled={unavailable}
                onChange={() => edit(stored.destination === 'icloud' ? undefined : { destination: 'icloud' })} />
            </label>
          </div>
          {unavailable && <div className="prefs-row documents-offline">
            <p role="status">iCloud Drive no está disponible en este Mac.</p>
            <button type="button" className="prefs-link" onClick={refresh}>
              <RefreshCw />Volver a comprobar
            </button>
          </div>}
          {revoked && <p className="prefs-warning" role="alert">Vuelve a elegir la carpeta de iCloud Drive para renovar el permiso de acceso.</p>}
          <div className="prefs-folder">
            <span>{needsFolder ? 'Carpeta de destino' : custom ? 'Carpeta personalizada' : 'Carpeta predeterminada'}</span>
            <div className="prefs-row">
              <span><Folder />{needsFolder ? 'Elige una carpeta en iCloud Drive para autorizar el acceso.' : <FolderPath path={folder!} />}</span>
              <button type="button" className="prefs-btn" disabled={blocked} onClick={() => run('choose')}>
                {needsFolder ? 'Elegir carpeta…' : 'Cambiar carpeta…'}
              </button>
            </div>
            <div className="prefs-row">
              {!dirty && <button type="button" className="prefs-link" disabled={blocked || revoked} onClick={() => run('reveal')}>
                <FolderOpen />Mostrar en Finder
              </button>}
              {custom && !(cloud && stored.requiresSelection) && <button type="button" className="prefs-link" disabled={blocked}
                onClick={() => edit(stored.destination === destination && !stored.custom ? undefined : { destination })}>
                Usar carpeta predeterminada
              </button>}
            </div>
          </div>
          <div className="prefs-actions end">
            <p className="prefs-footnote">El cambio se aplica a los justificantes nuevos y pendientes de copia. Los archivos anteriores se conservan en su ubicación.</p>
            {dirty && <button type="button" className="prefs-btn" onClick={() => edit()}>Descartar cambios</button>}
            <button type="submit" className="prefs-btn primary" disabled={!dirty || blocked || needsFolder}>
              <Save />{busy === 'save' ? 'Guardando…' : 'Guardar ubicación'}
            </button>
          </div>
        </fieldset>
        {error ? <div className="prefs-row documents-offline">
          <p role="alert" className="prefs-warning">{error}</p>
          <button type="button" className="prefs-link" disabled={status === 'loading'} onClick={refresh}>
            <RefreshCw />Actualizar ubicación
          </button>
        </div> : message && <p role="status" className="prefs-success">{message}</p>}
      </form>}
  </section>
}
