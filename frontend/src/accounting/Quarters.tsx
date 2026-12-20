import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, LockKeyhole } from 'lucide-react'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { Editor, Stat } from './controls'
import { eur, quarter, rangeFor, sum, today, type Snapshot } from './model'
import { balances, inRange, manualVAT, taxes } from './reportData'
import { Export } from './Reports'

export function quarterStatus(data: Snapshot, period: string) {
  const dates = rangeFor(period)
  const { output, input, assessed } = taxes(data, dates)
  const rows = balances(data, dates)
  const pending = data.pending.filter(s => !s.date || !Number.isFinite(Date.parse(s.date)) || inRange(s.date, dates))
  const items = data.entries.filter(e => inRange(e.date, dates))
  const settled = items.find(e => e.kind === 'vat' && !e.reversed)
  const vat = rows.filter(r => /^(472|477)/.test(r.code))
  const needsVAT = !settled && vat.some(r => r.debit !== r.credit)
  const debit = sum(rows, r => r.debit)
  const credit = sum(rows, r => r.credit)
  const recordedOutput = sum(vat.filter(r => r.code.startsWith('477')), r => r.credit - r.debit)
  const recordedInput = sum(vat.filter(r => r.code.startsWith('472')), r => r.debit - r.credit)
  const differs = !settled && (output !== recordedOutput || input !== recordedInput)
  return { dates, output, input, assessed, pending, items, settled, needsVAT, debit, credit, differs, recordedOutput, recordedInput }
}

export function Quarters() {
  const { data } = useBooks()
  const current = today()
  const [period, choose] = useState(quarter(current))
  const year = Number(period.slice(0, 4))
  const [memo, setMemo] = useState('')
  const years = [...new Set([Number(current.slice(0, 4)), Number(data.config!.start.slice(0, 4)),
    ...[...data.pending, ...data.entries].map(e => Number(e.date?.slice(0, 4))),
    ...[data.nextYear?.start, data.nextYear?.end].map(d => Number(d?.slice(0, 4))),
    ...data.closed.map(p => Number(p.slice(0, 4)))])].filter(y => y >= 1900 && y <= 9998).sort((a, b) => b - a)
  const dates = rangeFor(period)
  const closed = data.closed.includes(period)
  return <>
    <div className="ac-row">
      <div className="ac-actions ac-screen">
        <select aria-label="Año del trimestre" value={year} disabled={!!memo}
          onChange={e => choose(e.target.value + period.slice(4))}>
          {years.map(y => <option key={y}>{y}</option>)}
        </select>
        <div className="ac-tabs">{[1, 2, 3, 4].map(q => {
          const key = year + '-Q' + q
          return <button key={q} aria-pressed={key === period} disabled={!!memo} onClick={() => choose(key)}>
            {q}T{data.closed.includes(key) && <LockKeyhole aria-label="Cerrado" />}</button>
        })}</div>
      </div>
      <span>{formatDate(dates.from)} – {formatDate(dates.to)} · {closed ? 'Cerrado' : 'Abierto'}</span>
    </div>
    {dates.to < data.config!.start ? <p className="ac-warning">Este trimestre es anterior al inicio de la contabilidad.</p> :
      <Quarter key={period} period={period} closed={closed} memo={memo} setMemo={setMemo} />}
  </>
}

function Quarter({ period, closed, memo, setMemo }: {
  period: string; closed: boolean; memo: string; setMemo: (value: string) => void
}) {
  const { data, submit, busy, profile } = useBooks()
  const state = quarterStatus(data, period)
  const { items, pending, output, input, debit, credit, dates, settled, needsVAT, differs } = state
  const review = manualVAT(data)
  const blocked = review || !!pending.length || debit !== credit || !Number.isSafeInteger(debit)
  const label = period.slice(-1) + 'T ' + period.slice(0, 4) + ' de ' + profile.name
  function confirm(kind: 'close' | 'vat') {
    if (busy || blocked || closed || (kind === 'close' && needsVAT)) return
    const question = kind === 'close' ? 'Se bloquearán los asientos del ' + label + '. ¿Cerrar el trimestre?' :
      'Se generará el asiento de liquidación del ' + label + '. ¿Continuar?'
    if (window.confirm(question)) void submit({ kind, period })
  }
  return <>
    <div className="ac-stats">
      <Stat label="Asientos" value={String(items.length)} to="/journal" />
      <Stat label="Sin revisar" value={String(pending.length)} to="/accounting" />
      <Stat label="Debe" value={debit} /><Stat label="Haber" value={credit} />
    </div>
    {review && <p className="ac-warning">
      Este perfil requiere una revisión manual del IVA. La liquidación y el cierre trimestral están bloqueados.
      {' '}<Link to="/cash-vat">Simular criterio de caja</Link>
      {data.config?.regime === 'objective' && <> · <Link to="/modules">Consultar módulos</Link></>}
    </p>}
    {!!pending.length && <p className="ac-warning">
      Revisa todos los documentos y movimientos del trimestre, incluidos los que carecen de fecha válida. <Link to="/accounting">Abrir pendientes</Link>
    </p>}
    <section className="ac-box">
      <div className="ac-row"><h2><CalendarCheck />Cuotas del trimestre</h2><Link to="/registers">Abrir libros</Link></div>
      <div className="ac-stats">
        <Stat label="IVA devengado" value={output} /><Stat label="IVA deducible" value={input} />
        {state.assessed !== 0 && <Stat label="Del devengado, autorrepercutido" value={state.assessed} />}
        <Stat label="Diferencia de cuotas" value={output - input} />
      </div>
      {differs && <p className="ac-warning">Las cuotas de los documentos difieren de los movimientos del Mayor.
        Revisa 477 ({eur(state.recordedOutput)}) y 472 ({eur(state.recordedInput)}) antes de continuar.</p>}
      {settled ? <Link to={'/journal/' + settled.id}>Liquidación registrada · Asiento {settled.seq}</Link> :
        needsVAT ? <button className="ac-button ac-screen" disabled={closed || busy || blocked}
          onClick={() => confirm('vat')}>Registrar liquidación del IVA</button> : !review && <p>No hay cuotas pendientes de liquidar.</p>}
    </section>
    <section className="ac-box">
      <h2><LockKeyhole />{closed ? 'Trimestre cerrado' : 'Revisión y cierre'}</h2>
      <p>Descarga los libros de trabajo para revisarlos con tu asesoría. El cierre solo bloquea la contabilidad local.
        Esta operación no presenta declaraciones.</p>
      <Export title={period} dates={dates} />
      {data.years?.some(y => dates.to <= y.end) ? <p>Ejercicio cerrado definitivamente.</p> : closed ? <details className="ac-screen"><summary>Reabrir trimestre</summary>
        <Editor action="Confirmar reapertura" disabled={!memo.trim()} onSubmit={async () => {
          if (window.confirm('¿Volver a permitir asientos del ' + label + '?') &&
            await submit({ kind: 'reopen', period, memo: memo.trim() })) setMemo('')
        }}>
          <label>Motivo de reapertura<input required value={memo} maxLength={240} onChange={e => setMemo(e.target.value)} /></label>
        </Editor>
      </details> : <button className="ac-button primary ac-screen" disabled={busy || blocked || needsVAT}
        onClick={() => confirm('close')}>Cerrar trimestre</button>}
    </section>
  </>
}
