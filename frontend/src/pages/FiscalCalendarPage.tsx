import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, CalendarDays, CheckCheck, ChevronDown, Settings2 } from 'lucide-react'
import type { Profile } from '../types'
import { calendar, displayDate, guidance, order, periodName, type CalendarRow } from '../hacienda/calendar'
import { initialYear, saveYear, useFiscalBooks, useYear, years, type Checked, type RecordYear } from '../hacienda/records'
import '../hacienda/hacienda.css'

const settings = (year: number, missing?: string) => '/settings#hacienda/' + year + '/' + (missing || 'territory')
const pending = 'Pendiente de publicación'

function DeadlineRow({ item, year, manual, confirm, available }: {
  item: CalendarRow
  year: number
  manual?: RecordYear['checked'][string]
  confirm: (status: Checked | '') => void
  available: boolean
}) {
  const { model, period, dates, status, concept } = item
  const unresolved = period === 'Por determinar' || (model === '200' && !item.close)
  const unknown = status === 'No aplica' ? 'No procede' : 'Por determinar'
  const filing = dates.to ? (dates.from ? displayDate(dates.from) + ' – ' : '') + displayDate(dates.to)
    : unresolved ? unknown : pending
  const debit = !dates.acceptsDebit ? 'No procede' : dates.debit ? 'Hasta el ' + displayDate(dates.debit)
    : unresolved ? unknown : pending
  return <li className="tax-line">
    <div className="tax-row">
      <div className="tax-model"><strong>Modelo {model}</strong><span>{concept}</span></div>
      <span className="tax-period">{periodName(period)} · {year}</span>
      <div><small>Presentación</small><span>{filing}</span></div>
      <div><small>Domiciliación</small><span>{debit}</span></div>
      <div className="tax-states">
        <span className="tax-chip" data-result={status} title="Sugerencia local">{status}</span>
        {manual && <small><CheckCheck /> Manual · {manual.status}</small>}
      </div>
      <a href={dates.source} target="_blank" rel="noreferrer" aria-label={'Plazo oficial del ' + model + ' · ' + periodName(period)}>AEAT <ArrowUpRight /></a>
    </div>
    <details>
      <summary><ChevronDown /> Por qué <span>· Contrastar con el censo</span></summary>
      <div className="tax-detail">
        <div>
          <p><b>Sugerencia local · {status}</b></p>
          <p>{item.why}</p>
          {dates.note && <p>{dates.note}</p>}
          <div className="tax-links">
            {item.missing && <Link to={settings(year, item.missing)}>Revisar pregunta pendiente</Link>}
            <a href={item.source} target="_blank" rel="noreferrer">Instrucciones del modelo <ArrowUpRight /></a>
          </div>
        </div>
        <div>
          <p><b>Comprobación manual</b></p>
          <p>Consulta «Mis obligaciones» y revisa el período. La anotación es tuya y conserva la sugerencia local.</p>
          <select aria-label={'Comprobación manual ' + model + ' ' + period} value={manual?.status ?? ''} disabled={!available}
            onChange={event => confirm(event.currentTarget.value as Checked | '')}>
            <option value="">Sin comprobar</option>
            <option value="Aplica">He comprobado que aplica</option>
            <option value="No aplica">He comprobado que no aplica</option>
          </select>
          {manual && <p role="status">Registrado por ti el {new Date(manual.at).toLocaleString('es-ES')}.</p>}
        </div>
      </div>
    </details>
  </li>
}

function Calendar({ profile, selected }: { profile: Profile; selected?: number }) {
  const [year, setYear] = useState(() => selected && years.includes(selected) ? selected : initialYear())
  const [period, setPeriod] = useState('')
  const [status, setStatus] = useState('')
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const { books } = useFiscalBooks(profile.id!)
  const { key, answers, stored } = useYear(profile, year, books)
  const list = calendar(profile, answers, year)
  const rows = list.filter(row => (!period || row.period === period) && (!model || model === row.model)
    && (!status || (status === 'manual' ? stored?.checked[row.key] : row.status === status)))
  const adjust = (next: number) => {
    setYear(next)
    setPeriod('')
    setStatus('')
    setModel('')
    setError('')
  }
  useEffect(() => { if (selected && years.includes(selected)) adjust(selected) }, [selected])

  function confirm(row: CalendarRow, value: Checked | '') {
    const checked = { ...stored?.checked }
    if (value) checked[row.key] = { status: value, at: new Date().toISOString() }
    else delete checked[row.key]
    try {
      saveYear(key, stored, answers, checked)
      setError('')
    } catch (reason) { setError((reason as Error).message) }
  }
  const total = (name: string) => list.filter(r => r.status === name).length
  return <div className="tax-calendar">
    <div className="tax-head">
      <div><h1>Calendario fiscal</h1>
        <p>{profile.name} · {profile.type === 'company' ? 'Sociedad' : 'Autónomo'} · Ejercicio {year}</p></div>
      <Link to={settings(year)} className="prefs-btn"><Settings2 /> Obligaciones fiscales</Link>
    </div>
    {stored === undefined && <p role="alert">No se han podido leer los datos fiscales guardados. Se muestran solo sugerencias provisionales.</p>}
    {answers.territory !== 'common' && <p className="tax-callout">
      {answers.territory === 'foral' || answers.territory === 'other'
        ? 'Fuera de cobertura. Confirma la administración competente. Las fechas estatales se muestran solo como referencia.'
        : 'Completa el cuestionario del perfil para personalizar los modelos y sus plazos.'}
      {' '}<Link to={settings(year)}>Revisar territorio</Link>
    </p>}
    <div className="tax-filters">
      <label>Ejercicio<select value={year} onChange={e => adjust(Number(e.target.value))}>
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select></label>
      <label>Período<select value={period} onChange={e => setPeriod(e.target.value)}>
        <option value="">Todos</option>
        {order.filter(p => p === period || list.some(r => r.period === p)).map(p => <option value={p} key={p}>{periodName(p)}</option>)}
      </select></label>
      <label>Modelo<select value={model} onChange={e => setModel(e.target.value)}>
        <option value="">Todos</option>
        {[...new Set(list.map(r => r.model))].sort().map(m => <option key={m}>{m}</option>)}
      </select></label>
      <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Todos los estados</option>
        {['Aplica','Por confirmar','No aplica'].map(s => <option value={s} key={s}>{s} ({total(s)})</option>)}
        <option value="manual">Con anotación manual</option>
      </select></label>
    </div>
    <div className="tax-intro">
      <p><CalendarDays /> {rows.length} plazos · Sugerencias locales por vencimiento</p>
      <a href={guidance} target="_blank" rel="noreferrer">Cómo consultar «Mis obligaciones» <ArrowUpRight /></a>
    </div>
    <p>El ejercicio corresponde al período fiscal, aunque venza al año siguiente. Domiciliación solo si procede el ingreso. Revisa festivos locales y cambios normativos.</p>
    {year === 2025 && <p>Vista parcial de 2025 con vencimientos de 2026.</p>}
    {error && <p role="alert">{error}</p>}
    <ol>{rows.map(item => <DeadlineRow key={key + item.key} item={item} year={year} available={stored !== undefined}
      manual={stored?.checked[item.key]} confirm={value => confirm(item, value)} />)}</ol>
    {!rows.length && <p role="status">Sin coincidencias para estos filtros. <button onClick={() => adjust(year)}>Ver todos los plazos</button></p>}
    <footer>
      <p><strong>Ámbito estatal</strong> · AEAT, territorio común. Revisión del 23/12/2026. Se excluyen regímenes forales y particularidades territoriales.</p>
      <p><strong>Ámbito municipal</strong> · Consulta el IAE, las tasas y sus plazos en el ayuntamiento o entidad recaudadora competente.</p>
    </footer>
  </div>
}

export default function FiscalCalendarPage({ activeProfile, calendarYear }: { activeProfile: Profile | null; calendarYear?: number }) {
  if (!activeProfile?.id) return <p role="status">Selecciona un perfil para consultar el calendario fiscal.</p>
  return <Calendar key={activeProfile.id} profile={activeProfile} selected={calendarYear} />
}
