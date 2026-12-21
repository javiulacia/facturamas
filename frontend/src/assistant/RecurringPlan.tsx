import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../services/api'
import type { InvoiceSchedule, Profile } from '../types'
import { formatDate } from '../utils'

interface Props { profile: Profile; question: string }
interface Entry { id: string; client: string; name: string; dates: string[] }

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const normalize = (value: string) => value.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')

export function isRecurringPlan(question: string) {
  const text = normalize(question)
  const recurring = /\b(?:facturas (?:recurrentes|periodicas|programadas)|programaciones|emisiones recurrentes)\b/.test(text)
  return recurring && /\b(?:prepara(?:me|r)?|plan(?:ifica(?:me|r)?)?|prevision|revisa(?:r)?|proximas|calendario|muestra(?:me)?|cuando|que facturas|ver)\b/.test(text)
}

function initialMonth(question: string) {
  const text = normalize(question)
  const words = new Set(text.split(/\W+/))
  const named = months.filter(month => words.has(month))
  const years = text.match(/\b[1-9]\d{3}\b/g) ?? []
  const last = /\b(?:mes (?:anterior|pasado)|pasado mes)\b/.test(text)
  const next = /\b(?:proximo mes|mes (?:proximo|que viene))\b/.test(text)
  const current = /\b(?:este mes|mes actual)\b/.test(text)
  if (named.length + Number(last) + Number(next) + Number(current) > 1 || years.length > 1 ||
      (years.length && !named.length) || /\b(?:trimestre|semana|semestre|ayer|manana|hoy|ano)\b/.test(text) ||
      /\b\d{1,2}\b/.test(text)) return ''
  const now = new Date()
  const month = named.length ? months.indexOf(named[0]) : now.getMonth() + Number(next) - Number(last)
  const year = years[0] || String(now.getFullYear() + Number(!!named.length && month < now.getMonth()) + Math.floor(month / 12))
  return year + '-' + String((month + 12) % 12 + 1).padStart(2, '0')
}

function instant(value?: string | Date) {
  if (!value || String(value).startsWith('0001-01-01')) return null
  const time = new Date(value)
  if (!Number.isFinite(time.getTime())) throw Error()
  if (typeof value === 'string' && time.toISOString().slice(0, 10) !== value.slice(0, 10)) throw Error()
  return time
}

// Mirror GetDueSchedules and advanceScheduleDate. Mongo stores UTC instants.
// Go's AddDate normalizes 31 January + one month into March, without clamping.
function occurrences(row: InvoiceSchedule, month: string, now: number) {
  const next = instant(row.nextRunDate)
  const end = instant(row.endDate)
  if (!next || (end && end.getTime() < now)) return []
  if (!['weekly', 'monthly'].includes(row.frequency) || !Number.isSafeInteger(row.interval) || row.interval <= 0) throw Error()
  const from = Date.parse(month + '-01T00:00:00Z')
  const until = new Date(from)
  until.setUTCMonth(until.getUTCMonth() + 1)
  const dates: string[] = []
  while (next < until && (!end || next <= end)) {
    const current = next.getTime()
    if (row.frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7 * row.interval)
    else next.setUTCMonth(next.getUTCMonth() + row.interval)
    if (!(next.getTime() > current) || next.getUTCFullYear() > 9999) throw Error()
    if (current >= from) dates.push(new Date(current).toISOString().slice(0, 10))
  }
  return dates
}

function plan(data: InvoiceSchedule[], profileId: string, month: string) {
  if (!Array.isArray(data)) throw Error()
  const now = Date.now()
  const entries: Entry[] = []
  const ids = new Set<string>()
  for (const row of data) {
    if (row.profileId !== profileId || typeof row.active !== 'boolean') throw Error()
    if (!row.active) continue
    const { id, name, client } = row
    if (!id || !/^(?!0{24})[a-f0-9]{24}$/i.test(id) || ids.has(id) || !client?.name?.trim() || !name?.trim()) throw Error()
    ids.add(id)
    const dates = occurrences(row, month, now)
    if (dates.length) entries.push({ id, name, client: client.name, dates })
  }
  return entries.sort((a, b) => a.dates[0].localeCompare(b.dates[0]))
}

export default function RecurringPlan({ profile, question }: Props) {
  if (!profile.id || !/^[a-f0-9]{24}$/.test(profile.id)) return <p role="alert">Selecciona un perfil para preparar la previsión.</p>
  return <Forecast key={JSON.stringify([profile.id, question])} profileId={profile.id}
    name={profile.name} initial={initialMonth(question)} />
}

function Forecast({ profileId, name, initial }: { profileId: string; name: string; initial: string }) {
  const [month, setMonth] = useState(initial)
  const [entries, setEntries] = useState<Entry[] | null>(null)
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
      const { data } = await apiClient.get<InvoiceSchedule[]>('/invoice-schedules', {
        headers: { 'X-Profile-Id': profileId }, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setEntries(plan(data, profileId, month))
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
