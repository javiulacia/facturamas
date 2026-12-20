import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Plus, Trash2 } from 'lucide-react'
import { downloadFile } from '../utils/download'
import { useBooks } from './books'
import { Empty, Stat } from './controls'
import { eur, today } from './model'
import { estimateModules, modulesCSV, type ModuleInput } from './moduleEstimate'

const empty = () => ({ name: '', units: '', rate: '' })

export function Modules() {
  const { data: { config }, profile } = useBooks()
  if (config?.regime !== 'objective') {
    return <Empty>Esta herramienta solo está disponible para perfiles en estimación objetiva.
      {' '}<Link to="/accounting-setup">Ver configuración contable</Link></Empty>
  }
  return <Worksheet key={profile.id} profile={profile.name} activity={config.activity} />
}

function Worksheet({ profile, activity }: { profile: string; activity: string }) {
  const [year, setYear] = useState(() => today().slice(0, 4))
  const [rows, setRows] = useState<ModuleInput[]>([empty()])
  const [reduction, setReduction] = useState('')
  const [adjustment, setAdjustment] = useState('')
  const [error, fail] = useState('')
  const estimate = estimateModules(rows, reduction, adjustment)
  const validYear = /^[1-9]\d{3}$/.test(year)
  const valid = validYear && estimate.valid
  const incomplete = rows.some(r => !r.name.trim() || !r.units.trim() || !r.rate.trim())

  function edit(index: number, patch: Partial<ModuleInput>) {
    setRows(list => list.map((item, i) => i === index ? { ...item, ...patch } : item))
  }
  function save() {
    fail('')
    try {
      const file = modulesCSV(estimate, profile, activity, year)
      downloadFile(new Blob([file], { type: 'text/csv;charset=utf-8' }), 'Simulacion-modulos-' + year + '.csv')
    } catch { fail('No se pudo exportar la hoja de trabajo.') }
  }

  return <>
    <div className="ac-row">
      <div><h2>{activity}</h2><p>{profile} · Estimación objetiva</p></div>
      <label>Ejercicio<input type="number" min="1000" max="9999" value={year} onChange={e => setYear(e.target.value)} /></label>
    </div>
    <p>Introduce las unidades y el rendimiento en euros de cada módulo. Comprueba los importes aplicables a tu actividad y ejercicio.
      Esta simulación local no genera asientos ni declaraciones. Descarga el CSV antes de salir para conservar los datos.</p>
    <section className="ac-box">
      <div className="ac-row">
        <h2>Módulos</h2>
        <button className="ac-button" onClick={() => setRows(list => [...list, empty()])}><Plus />Añadir módulo</button>
      </div>
      {rows.map((row, i) => <div className="ac-line" key={i}>
        <label>Módulo {i + 1}
          <input value={row.name} maxLength={140} onChange={e => edit(i, { name: e.target.value })} /></label>
        <label>Unidades
          <input className="ac-num" inputMode="decimal" maxLength={19} value={row.units} placeholder="0,0000"
            onChange={e => edit(i, { units: e.target.value })} /></label>
        <label>€/unidad
          <input className="ac-num" inputMode="decimal" maxLength={16} value={row.rate} placeholder="0,00"
            onChange={e => edit(i, { rate: e.target.value })} /></label>
        <div className="ac-num"><small>Rendimiento</small><strong>{eur(estimate.lines[i].amount)}</strong></div>
        <button className="ac-icon" disabled={rows.length < 2} aria-label={'Eliminar módulo ' + (i + 1)}
          onClick={() => setRows(list => list.filter((_, n) => n !== i))}><Trash2 /></button>
      </div>)}
      <p>Hasta cuatro decimales en unidades y dos en euros. Cada módulo se redondea al céntimo.</p>
    </section>
    <section className="ac-box">
      <h2>Reducciones y ajustes manuales</h2>
      <div className="ac-fields">
        <label>Reducciones (€)<input className="ac-num" inputMode="decimal" maxLength={16} value={reduction} placeholder="0,00"
          onChange={e => setReduction(e.target.value)} /></label>
        <label>Ajuste con signo (€)<input className="ac-num" maxLength={16} value={adjustment} placeholder="0,00"
          onChange={e => setAdjustment(e.target.value)} /></label>
      </div>
      <p>Las reducciones se restan. Escribe el ajuste en negativo si también debe restarse.</p>
    </section>
    {(!validYear || (!estimate.valid && !incomplete)) && <p className="ac-warning" role="alert">
      Revisa el ejercicio, los decimales y los importes. Solo el ajuste admite valores negativos.</p>}
    <div className="ac-stats" aria-live="polite">
      <Stat label="Rendimiento previo" value={estimate.gross} />
      <Stat label="Reducciones" value={estimate.less} />
      <Stat label="Ajustes" value={estimate.correction} />
      <Stat label="Rendimiento estimado" value={valid ? estimate.result : '—'} />
    </div>
    <div className="ac-actions">
      <button className="ac-button primary" disabled={!valid} onClick={save}><Download />Descargar hoja CSV</button>
      {incomplete && <span>Completa el nombre, las unidades y el rendimiento de cada módulo.</span>}
      {error && <span className="ac-alert" role="alert">{error}</span>}
    </div>
  </>
}
