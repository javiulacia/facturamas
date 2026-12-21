import { useEffect, useRef, useState } from 'react'
import { Cloud, ContactRound, ReceiptText, Trash2, UsersRound } from 'lucide-react'
import { apiError, settingsAPI } from '../services/api'
import type { Profile } from '../types'
import { Popup } from '../workspace/Launcher'

const resets = [
  { title: 'Facturas', Icon: ReceiptText, run: settingsAPI.resetInvoices,
    detail: 'Se eliminarán todas las facturas y se reiniciará su numeración.' },
  { title: 'Clientes', Icon: UsersRound, run: settingsAPI.resetClients,
    detail: 'Se eliminarán los clientes guardados. Las facturas se conservarán.' },
  { title: 'Contactos', Icon: ContactRound, run: settingsAPI.resetContacts,
    detail: 'Se eliminarán los contactos guardados. Los clientes se conservarán.' },
]

type Reset = typeof resets[number]
const confirmation = 'ELIMINAR'

function ConfirmReset({ item, profile, cancel, confirm }: {
  item: Reset
  profile: Profile
  cancel: () => void
  confirm: () => void
}) {
  const [text, setText] = useState('')
  const action = 'Eliminar ' + item.title.toLowerCase()

  return <Popup label={action} close={cancel}>
    <div className="prefs-reset-confirm">
      <h2><Trash2 />{action}</h2>
      <p>Perfil afectado · <strong>{profile.name}</strong></p>
      <p>{item.detail} Esta acción no se puede deshacer.</p>
      <label>Escribe <strong>{confirmation}</strong> para confirmar
        <input autoComplete="off" autoCorrect="off" spellCheck={false} value={text}
          onChange={event => setText(event.target.value)} />
      </label>
      <div className="prefs-actions end">
        <button type="button" className="prefs-btn" onClick={cancel}>Cancelar</button>
        <button type="button" className="prefs-btn danger" disabled={text !== confirmation}
          onClick={() => { if (text === confirmation) confirm() }}>{action}</button>
      </div>
    </div>
  </Popup>
}

export default function DataActions({ profile, visible, backups }: {
  profile: Profile
  visible: boolean
  backups: () => void
}) {
  const [selected, setSelected] = useState<Reset>()
  const [busy, setBusy] = useState<Reset>()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const submitting = useRef(false)

  useEffect(() => {
    if (!visible) setSelected(undefined)
    else return window.invoicesDesktop?.security?.onLock(() => setSelected(undefined))
  }, [visible])

  async function remove(item: Reset) {
    if (!visible || !profile.id || selected !== item || submitting.current) return
    submitting.current = true
    setSelected(undefined)
    setBusy(item)
    try {
      // Bind the request to the profile shown in the confirmation dialog.
      await item.run(profile.id)
      setSuccess('Se han eliminado los datos de ' + item.title.toLowerCase() + ' de ' + profile.name + '.')
    } catch (reason) {
      setError(apiError(reason, 'No se pudo completar la operación.'))
    } finally {
      submitting.current = false
      setBusy(undefined)
    }
  }

  return <section className="prefs-panel prefs-delete" aria-label="Eliminar datos">
    <div className="prefs-row">
      <h2><Trash2 />Eliminar datos</h2>
      <button type="button" className="prefs-link" onClick={backups}><Cloud />Copias de seguridad</button>
    </div>
    <p>Estas acciones solo afectan a <strong>{profile.name}</strong>. Descarga una copia antes de continuar.</p>
    {resets.map(item => <div className="prefs-reset" key={item.title}>
      <item.Icon />
      <div>
        <h3>{item.title}</h3>
        <p>{item.detail}</p>
      </div>
      <button type="button" className="prefs-btn danger" disabled={!!busy || !profile.id || !visible}
        onClick={() => { setSuccess(''); setError(''); setSelected(item) }}>
        {busy === item ? 'Eliminando…' : 'Eliminar ' + item.title.toLowerCase()}
      </button>
    </div>)}
    {success && <p className="prefs-success" role="status">{success}</p>}
    {error && <p className="prefs-warning" role="alert">{error}</p>}
    {visible && selected && <ConfirmReset item={selected} profile={profile}
      cancel={() => setSelected(undefined)} confirm={() => remove(selected)} />}
  </section>
}
