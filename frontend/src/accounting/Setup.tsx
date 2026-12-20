import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarRange, Landmark } from 'lucide-react'
import { useBooks } from './books'
import { AccountField, Editor } from './controls'
import { today, type Config } from './model'

const activities = {
  company: 'Sociedad',
  objective: 'Empresarial en estimación objetiva (módulos)',
  professional: 'Profesional en estimación directa',
  simplified: 'Empresarial en directa simplificada',
  normal: 'Empresarial mercantil en directa normal',
  nonmercantile: 'Empresarial no mercantil en directa normal',
}

export function Setup() {
  const { data: { config, entries, assets, closed }, profile, submit } = useBooks()
  const company = profile.type === 'company'
  const [values, set] = useState<Config>(config ?? {
    start: today().slice(0, 4) + '-01-01', activity: '', regime: company ? 'company' : 'professional',
    plan: 'pgc', yearStart: 1, auto: false, bank: '572',
  })
  const locked = !!(entries.length || assets?.length || closed.length)
  const review = values.regime === 'objective' || !!values.vatReview
  return <Editor action={config ? 'Guardar configuración' : 'Activar contabilidad'} onSubmit={() =>
    void submit({ kind: 'setup', config: { ...values, activity: values.activity.trim() } }, config ? undefined : '/accounting')}>
    <section className="ac-box">
      <h2><CalendarRange />Actividad y ejercicio</h2>
      <p>Configura los libros de trabajo en euros para este perfil. El inicio delimita qué operaciones revisar.</p>
      <div className="ac-fields">
        <label>Actividad principal<input required maxLength={120} value={values.activity} placeholder="Ej. Consultoría"
          onChange={e => set({ ...values, activity: e.target.value })} /></label>
        <label>Tipo de actividad<select disabled={company || locked} value={values.regime}
          onChange={e => set({ ...values, regime: e.target.value as Config['regime'],
            ...(e.target.value === 'objective' ? { auto: false, vatReview: true } : {}) })}>
          {Object.entries(activities).filter(([id]) => (id === 'company') === company)
            .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Inicio de la contabilidad<input required type="date" disabled={locked} value={values.start}
          onChange={e => set({ ...values, start: e.target.value })} /></label>
        <label>Primer mes del ejercicio<select value={values.yearStart} disabled={locked}
          onChange={e => set({ ...values, yearStart: Number(e.target.value) })}>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>
            {new Date(2026, i, 1).toLocaleString('es-ES', { month: 'long' })}
          </option>)}
        </select></label>
      </div>
      {locked && <p>Este perfil ya tiene actividad contable. Se conservan el ejercicio, el régimen y el plan de origen.</p>}
    </section>
    <section className="ac-box">
      <h2><Landmark />Cuentas y registro</h2>
      <div className="ac-fields">
        <label>Plan contable<select disabled={locked} value={values.plan}
          onChange={e => set({ ...values, plan: e.target.value as Config['plan'] })}>
          <option value="pgc">Plan General de Contabilidad</option><option value="pymes">PGC de Pymes</option>
        </select></label>
        <AccountField label="Cuenta bancaria principal" value={values.bank} prefix="572[0-9]{0,9}"
          set={bank => set({ ...values, bank })} />
      </div>
      <label className="ac-check"><input type="checkbox" checked={review} disabled={values.regime === 'objective'}
        onChange={e => set({ ...values, vatReview: e.target.checked, auto: false })} />
        Revisión manual de IVA y cierres, incluido el criterio de caja</label>
      {review && <p className="ac-warning">Se desactivan el registro automático de ventas, la liquidación y los cierres.
        Las simulaciones de caja y módulos sirven para revisar importes con tu asesoría. El Diario conserva el criterio de devengo.</p>}
      <label className="ac-check"><input type="checkbox" checked={values.auto} disabled={review}
        onChange={e => set({ ...values, auto: e.target.checked })} />Contabilizar automáticamente las ventas compatibles</label>
      <p>El registro automático utiliza la cuenta 705 de servicios y admite IVA del 21 %, 10 % o 4 %.
        Las facturas históricas marcadas como pagadas requieren revisión y el registro del cobro real.</p>
      {config && <div className="ac-actions"><Link to="/balances">Ver cuentas</Link><Link to="/journal/new">Registrar apertura</Link>
        <Link to="/accounting">Revisar pendientes</Link></div>}
    </section>
  </Editor>
}

export function NewAccount() {
  const { submit, data } = useBooks()
  const [account, code] = useState('')
  const [memo, name] = useState('')
  return <Editor cancel="/balances" action="Crear cuenta" warning={data.accounts[account] ? 'Esta cuenta ya existe.' : ''}
    onSubmit={() => void submit({ kind: 'account', account, memo: memo.trim() }, '/balances')}>
    <div className="ac-box ac-fields">
      <label>Código<input required pattern="[0-9]{3,12}" maxLength={12} inputMode="numeric" value={account} onChange={e => code(e.target.value.trim())} /></label>
      <label>Nombre<input required maxLength={120} value={memo} onChange={e => name(e.target.value)} /></label>
    </div>
  </Editor>
}
