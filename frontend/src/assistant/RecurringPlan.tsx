import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { readList } from './profileReader'
import type { Profile } from '../types'
import { forecast, initialMonth, type ForecastEntry } from './domain/recurrence'
import { formatDate } from '../utils'

interface Props { profile: Profile; question: string }

export default function RecurringPlan({ profile, question }: Props) {
  if (!profile.id || !/^[a-f0-9]{24}$/.test(profile.id)) return <p role="alert">Selecciona un perfil para preparar la previsión.</p>
  return <Forecast key={JSON.stringify([profile.id, question])} profileId={profile.id}
    name={profile.name} initial={initialMonth(question)} />
}

function Forecast({ profileId, name, initial }: { profileId: string; name: string; initial: string }) {
  const [month, setMonth] = useState(initial)
  const [entries, setEntries] = useState<ForecastEntry[] | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  const job = useRef<AbortController>()
  useEffect(() => () => job.current?.abort(), [])

  function discard() {
    job.current?.abort()
    setEntries(null)
    setStatus('idle')
  }

  async function load() {
    const controller = new AbortController()
    job.current = controller
    setStatus('loading')
    setEntries(null)
    try {
      // listSchedules also generates due invoices. Use only its read endpoint.
      const data = await readList(profileId, '/invoice-schedules', controller.signal)
      if (controller.signal.aborted) return
      setEntries(forecast(data, profileId, month))
      setStatus('idle')
    } catch {
      if (!controller.signal.aborted) setStatus('failed')
    }
  }

  const count = entries?.reduce((total, row) => total + row.dates.length, 0)
  return <section className="ai-answer" aria-label="Previsión de facturas recurrentes">
    <h2>Facturas recurrentes · {name}</h2>
    <p>Previsión local de todas las programaciones activas del perfil elegido. Consultarla no emite facturas ni cambia las fechas.</p>
    <div className="ai-actions">
      <label>Mes de emisión <input type="month" value={month} min="1000-01" max="9999-12"
        onChange={event => { discard(); setMonth(event.target.value) }} /></label>
      {status === 'loading' ? <span role="status">Consultando…</span> :
        <button type="button" className="prefs-btn" disabled={!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(month)} onClick={load}>
          {entries ? 'Actualizar previsión' : 'Consultar previsión'}
        </button>}
      {(status !== 'idle' || entries) && <button type="button" className="prefs-btn" onClick={discard}>
        {status === 'loading' ? 'Cancelar consulta' : 'Descartar previsión'}
      </button>}
    </div>
    {status === 'failed' && <p role="alert">No se pudo verificar la previsión de este perfil. Vuelve a consultarla.</p>}
    {entries && <>
      <strong role="status">{count === 1 ? '1 emisión prevista' : count + ' emisiones previstas'}</strong>
      <p>Desde la próxima fecha registrada, incluidas las pendientes. Se excluyen programaciones pausadas y finalizadas.</p>
      {entries.map(row => <Link key={row.id} to={'/invoice-schedules/' + row.id + '/edit'}>
        <span>{row.client} · {row.name}</span>
        <span>{row.dates.map(formatDate).join(' · ')}</span>
        <span>Revisar programación</span>
      </Link>)}
    </>}
  </section>
}
