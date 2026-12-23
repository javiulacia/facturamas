import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ClipboardList, Save } from 'lucide-react'
import type { Profile } from '../types'
import { IdentityPanel } from './IdentityPanel'
import { indications, initialYear, saveYear, useFiscalBooks, useYear, years, type RecordYear } from './records'
import { questions, type Answers, type Question } from './rules'
import './hacienda.css'

interface Props {
  profile: Profile
  visible: boolean
  target?: { path: string }
  onDirty: (value: boolean) => void
}

const sections: Record<string, string> = {
  social: 'Actividad e IRPF', corporate: 'Impuesto sobre Sociedades', vat: 'IVA',
  withholding: 'Retenciones practicadas', third: 'Operaciones con terceros',
}

function Field({ field, value, hint, change }: {
  field: Question; value: string; hint?: string; change: (value: string) => void
}) {
  const { id, label, options } = field
  return <label className="tax-field" data-field={id}>
    <span>{label}</span>
    {options ? <select aria-label={label} value={value} onChange={event => change(event.target.value)}>
      <option value="">Sin responder</option>
      {options.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
    </select> : <input aria-label={label} type={field.type} value={value} maxLength={id === 'close' ? 5 : 10}
      placeholder={id === 'close' ? 'MM-DD' : undefined} onChange={event => change(event.target.value)} />}
    {field.hint && <span className="tax-hint">{field.hint}</span>}
    {!options && <button className="tax-clear" type="button" onClick={() => change('')}>No lo sé · dejar en blanco</button>}
    {hint && <span className="tax-evidence">Indicio contable · {hint}</span>}
  </label>
}

function targetYear(target?: Props['target']) {
  const n = Number(target?.path.split('/')[1])
  return years.includes(n) ? n : initialYear()
}

export default function TaxSettings({ profile, visible, target, onDirty }: Props) {
  const [year, setYear] = useState(() => targetYear(target))
  const [draft, setDraft] = useState<{ base: RecordYear | null; answers: Answers }>()
  const [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const { books, status, reload } = useFiscalBooks(profile.id!)
  const { key, stored, answers: saved, suggestions } = useYear(profile, year, books)
  const answers = draft?.answers ?? saved
  const fields = questions(profile, answers, undefined, year)
  const hints = indications(books, year)
  const dirty = Boolean(draft)
  const territory = answers.territory
  const uncertain = fields.filter(f => !answers[f.id] || answers[f.id] === 'unknown')
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  function switchYear(next: number) {
    if (year === next) return
    if (draft && !window.confirm('¿Descartar las respuestas sin guardar para cambiar de ejercicio?')) return
    setYear(next)
    setDraft(undefined)
    setError('')
  }

  useEffect(() => {
    if (target) switchYear(targetYear(target))
  }, [target])
  useEffect(() => {
    if (!target || !visible || status === 'loading' || year !== targetYear(target)) return
    const id = target.path.split('/')[2]
    if (!id || !/^[a-zA-Z0-9]+$/.test(id)) return
    const element = form.current?.querySelector<HTMLElement>('[data-field="' + id + '"] :is(select,input)')
    element?.focus({ preventScroll: true })
    if (id !== 'territory') element?.scrollIntoView?.({ block: 'center' })
  }, [visible, target, year, status])

  function showCertificate() {
    const panel = form.current?.parentElement?.querySelector<HTMLElement>('.tax-identity')
    panel?.focus({ preventScroll: true })
    panel?.scrollIntoView?.({ block: 'start' })
  }

  function change(field: string, value: string) {
    if (stored === undefined) return
    setError('')
    const next = { ...answers, [field]: value }
    setDraft({ base: draft ? draft.base : stored, answers: next })
  }

  function save() {
    if (fields.some(f => f.id === 'close') && answers.close) {
      const day = year + '-' + answers.close
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0,10) !== day) {
        setError('Comprueba el cierre fiscal. Usa MM-DD o déjalo en blanco si no lo sabes.')
        return
      }
    }
    const base = draft ? draft.base : stored
    if (base && Object.keys(base.checked).length &&
        !window.confirm('Cambiar las respuestas requiere volver a contrastar este ejercicio. ¿Guardar y retirar sus comprobaciones manuales?')) return
    try {
      // Ignore dependent answers left over from a different branch of the form.
      const current: Answers = {}
      for (const { id } of fields) if (answers[id] !== undefined) current[id] = answers[id]
      if (answers.activity) current.activity = answers.activity
      saveYear(key, base, current, {})
      setError('')
      setDraft(undefined)
    } catch (reason) { setError((reason as Error).message) }
  }
  return <div className="tax-settings prefs-columns">
    <form className="prefs-panel" ref={form} onSubmit={event => { event.preventDefault(); save() }}>
      <div className="tax-head">
        <h2><ClipboardList />Obligaciones fiscales</h2>
        <label>Ejercicio <select value={year} onChange={e => switchYear(Number(e.target.value))}>
          {years.map(y => <option key={y}>{y}</option>)}
        </select></label>
      </div>
      <p>Las respuestas se guardan en este Mac para {profile.name} durante el ejercicio {year}. Puedes revisarlas sin modificar otros años.</p>
      <button type="button" className="tax-link tax-jump" onClick={showCertificate}>Ir al certificado y al acceso a la AEAT</button>
      {status === 'failed' && <p>Sin indicios contables. Puedes continuar o <button type="button" onClick={reload}>volver a cargar los libros</button>.</p>}
      {!stored && Object.keys(suggestions).length > 0 && <p>Revisa los datos sugeridos desde tu configuración contable.</p>}
      {stored === undefined && <p role="alert">No se puede leer el registro guardado. Se conserva sin modificar.</p>}
      <fieldset disabled={stored === undefined || status === 'loading'}>
        {fields.map(field => <div key={field.id}>
          {sections[field.id] && <h3>{sections[field.id]}</h3>}
          {field.id === 'eu' && !fields.some(f => f.id === 'third') && <h3>Operaciones intracomunitarias</h3>}
          <Field field={field} value={answers[field.id] ?? ''} change={value => change(field.id, value)}
            hint={hints[field.id]} />
        </div>)}
      </fieldset>
      {(territory === 'foral' || territory === 'other') && <p className="prefs-warning">Fuera de cobertura. Revisa las obligaciones de cada administración competente.</p>}
      <div className="tax-save">
        {error && <p role="alert">{error}</p>}
        <p role="status">{dirty ? 'Cambios sin guardar' : stored ? 'Guardado el ' + new Date(stored.savedAt).toLocaleString('es-ES') : 'Propuesta local'}
          {uncertain.length > 0 && ' · ' + uncertain.length + ' por revisar'}</p>
        <div className="prefs-actions">
          <button type="submit" className="prefs-btn primary" disabled={!dirty || status === 'loading'}><Save />Guardar respuestas</button>
          {dirty && <button className="prefs-btn" type="button" onClick={() => { setDraft(undefined); setError('') }}>Descartar cambios</button>}
          {!dirty && <Link className="tax-link" to={'/fiscal-calendar#year/' + year}><CalendarDays /> Ver calendario</Link>}
        </div>
      </div>
    </form>
    {visible && <IdentityPanel key={profile.id + '-' + profile.updatedAt} id={profile.id!} />}
  </div>
}
