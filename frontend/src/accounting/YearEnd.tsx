import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, LockKeyhole } from 'lucide-react'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { Editor, Stat } from './controls'
import { Export } from './Reports'
import { eur, type Annual } from './model'

function ConfirmYear({ year }: { year: Annual }) {
  const { profile, submit } = useBooks()
  const [memo, setMemo] = useState('')
  const [reviewed, confirm] = useState(false)
  const [backup, saved] = useState(false)
  const { start, end, next, issues = [] } = year
  const label = formatDate(start) + ' – ' + formatDate(end)
  return <>
    <div className="ac-stats">
      <Stat label="Ejercicio" value={label} />
      <Stat label="Resultado del ejercicio" value={year.profit} to="/annual-reports" />
      <Stat label="Siguiente apertura" value={formatDate(next)} />
    </div>
    <section className="ac-box">
      <h2><CalendarCheck />Preparación del cierre</h2>
      <p>Comprueba las existencias, el inmovilizado, las periodificaciones y el impuesto sobre beneficios que corresponda antes del último bloqueo trimestral.</p>
      <div className="ac-actions">
        <Link to="/fixed-assets">Inmovilizado</Link><Link to="/inventory">Existencias</Link>
        <Link to="/deferrals">Periodificaciones</Link><Link to="/quarters">Trimestres</Link>
        <Link to="/annual-reports">Informes anuales</Link>
      </div>
      <Export title={label} dates={{ from: start, to: end }} />
    </section>
    {issues.length ? <section className="ac-box">
      <h2>Falta revisar</h2><ul>{issues.map((message, index) => <li key={index}>{message}</li>)}</ul>
      <Link to="/accounting">Revisar operaciones</Link>
    </section> : <Editor action="Cerrar ejercicio y abrir el siguiente" disabled={!memo.trim() || !backup || !reviewed} onSubmit={() => {
      if (window.confirm('¿Cerrar definitivamente el ejercicio ' + label + ' de ' + profile.name + '? Quedarán bloqueados los trimestres y se trasladarán los saldos.')) {
        void submit({ kind: 'yearEnd', date: end, memo: memo.trim() })
      }
    }}>
      <section className="ac-box">
        <h2><LockKeyhole />Confirmación del cierre</h2>
        <p>El cierre regulariza ingresos y gastos contra la cuenta 129. Los saldos de balance se cierran y se abren al día siguiente. No se generan apuntes con saldo cero.</p>
        <p className="ac-warning">Es definitivo. No podrás reabrir estos trimestres. La presentación de cuentas e impuestos se realiza por separado.</p>
        <label className="ac-check"><input type="checkbox" checked={reviewed} onChange={e => confirm(e.target.checked)} />
          He revisado los ajustes y los saldos. No he duplicado la apertura manualmente.</label>
        <label className="ac-check"><input type="checkbox" checked={backup} onChange={e => saved(e.target.checked)} />
          Conservo una copia de este perfil.</label>
        <label>Nota del cierre<input required maxLength={240} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      </section>
    </Editor>}
  </>
}

export function YearEnd() {
  const { data: { years, nextYear } } = useBooks()
  return <>
    {nextYear && <ConfirmYear key={nextYear.end} year={nextYear} />}
    {years?.length ? <section className="ac-box">
      <h2>Ejercicios cerrados</h2>
      {years.slice().reverse().map(y => <div key={y.end} className="ac-row">
        <div className="ac-grow"><strong>{formatDate(y.end)} · {eur(y.profit)}</strong><p>{y.memo}</p></div>
        {y.result && <Link to={'/journal/' + y.result}>Resultado</Link>}
        {y.close && <Link to={'/journal/' + y.close}>Cierre</Link>}
        {y.open && <Link to={'/journal/' + y.open}>Apertura</Link>}
      </div>)}
    </section> : null}
  </>
}
