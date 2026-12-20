import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDate } from '../utils'
import { useBooks } from './books'
import { Empty, Stat } from './controls'
import { eur, quarter, rangeFor, today } from './model'
import { fiscalYear, inRange, manualVAT, type Dates, type Grid } from './reportData'
import { Export, ReportTable } from './Reports'
import { comparison, exerciseDates, paymentTaxes, statements, vatReport, type Choices, type Classification } from './annual'

const modes = ['Balance', 'Pérdidas y ganancias', '303', '390', '111 y 115', '130', '200'] as const
type Mode = typeof modes[number]
const titles: Record<Mode, string> = {
  Balance: 'Balance comparado', 'Pérdidas y ganancias': 'Pérdidas y ganancias comparadas',
  '303': '303 · IVA del trimestre', '390': '390 · Resumen anual de IVA', '111 y 115': '111 y 115 · Retenciones practicadas',
  '130': '130 · Actividad acumulada', '200': '200 · Resultado contable de la sociedad',
}

export function AnnualReports() {
  const { data, profile } = useBooks()
  const month = data.config!.yearStart
  const now = today()
  const [selected, show] = useState<Mode>('Balance')
  const objective = data.config!.regime === 'objective'
  const available = modes.filter(item => item !== (profile.type === 'company' ? '130' : '200') &&
    !(objective && item === '130'))
  const mode = available.includes(selected) ? selected : 'Balance'
  const [year, choose] = useState(Number(fiscalYear(month, now).from.slice(0, 4)))
  const [calendar, select] = useState(Number(now.slice(0, 4)))
  const [part, pick] = useState(quarter(now).slice(-1))
  const [choices, classify] = useState<Choices>({})
  const financial = mode === 'Balance' || mode === 'Pérdidas y ganancias' || mode === '200'
  const quarterly = mode === '303' || mode === '111 y 115' || mode === '130'
  const period = rangeFor(calendar + '-Q' + part)
  const dates = financial ? exerciseDates(year, month) : mode === '390' ? rangeFor(String(calendar))
    : mode === '130' ? { from: calendar + '-01-01', to: period.to } : period
  const pending = data.pending.filter(item => !item.date || inRange(item.date, dates)).length
  const years = [...new Set([year, calendar, ...[now, data.config!.start, ...data.entries.map(e => e.date)].map(date =>
    Number((financial ? fiscalYear(month, date).from : date).slice(0, 4)))])].sort((a, b) => b - a)
  return <>
    <div className="ac-tabs ac-screen">
      {available.map(item =>
        <button key={item} aria-pressed={mode === item} onClick={() => show(item)}>{item}</button>)}
      {objective && <Link to="/modules" className="px-3">Módulos</Link>}
    </div>
    <div className="ac-row">
      <div>
        <h2>{titles[mode]}</h2>
        <p>{formatDate(dates.from)} – {formatDate(dates.to)} · Importes en euros</p>
      </div>
      <div className="ac-actions ac-screen">
        <label>{financial ? 'Año de inicio' : 'Año natural'}<select value={financial ? year : calendar}
          onChange={e => (financial ? choose : select)(Number(e.target.value))}>
          {years.map(value => <option key={value}>{value}</option>)}
        </select></label>
        {quarterly && <label>Trimestre<select value={part} onChange={e => pick(e.target.value)}>
          {[1, 2, 3, 4].map(q => <option key={q} value={q}>{q}T</option>)}
        </select></label>}
      </div>
    </div>
    {pending > 0 && <p className="ac-warning"><Link to="/accounting">Operaciones pendientes de revisión · {pending}</Link>.
      Solo se incluyen los asientos registrados.</p>}
    {data.config!.start > dates.from && <p className="ac-warning">La contabilidad de este perfil comienza el {formatDate(data.config!.start)}.
      El periodo puede estar incompleto.</p>}
    {mode === 'Balance' || mode === 'Pérdidas y ganancias' ? <Compared year={year} mode={mode} /> :
      mode === '303' || mode === '390' ? <Vat dates={dates} mode={mode} /> :
        mode === '111 y 115' ? <Payments dates={dates} choices={choices} assign={(key, model) => classify({ ...choices, [key]: model })} /> :
          <Income dates={dates} company={mode === '200'} />}
    <p>Informe de trabajo para contrastar con tu asesoría. Facturamas no determina la obligación de declarar,
      calcula cuotas a ingresar ni presenta modelos.</p>
  </>
}

function Compared({ year, mode }: { year: number; mode: 'Balance' | 'Pérdidas y ganancias' }) {
  const { data } = useBooks()
  const { current, past, table, dates } = comparison(data, year, mode)
  if (!current.available && !past.available) return <Empty>No hay asientos en estos dos ejercicios.</Empty>
  return <>
    {mode === 'Balance' ? <>
      <div className="ac-stats">
        <Stat label="Activo" value={current.assets} /><Stat label="Pasivo" value={current.liabilities} />
        <Stat label="Patrimonio con resultado" value={current.netEquity} /><Stat label="Diferencia" value={current.difference} />
      </div>
      <p>Se incluye la apertura del ejercicio seleccionado y se excluyen la regularización del resultado y el cierre.
        Los grupos 4 y 5 se agrupan por el signo del saldo.</p>
      {!current.opening && past.available && <p className="ac-warning">Sin asiento de apertura automática en el ejercicio seleccionado.
        Comprueba los saldos iniciales en el Diario.</p>}
      {(current.unmapped.length > 0 || past.unmapped.length > 0) && <p className="ac-warning">
        Hay cuentas pendientes de clasificar. Sus importes figuran al final de la tabla.</p>}
    </> : <>
      <div className="ac-stats">
        <Stat label="Ingresos" value={current.income} /><Stat label="Gastos" value={current.expense} />
        <Stat label="Resultado" value={current.result} />
      </div>
      <p>Movimientos de los grupos 6 y 7 antes de la regularización y el cierre. Los gastos se restan de los ingresos.</p>
    </>}
    {(!current.available || !past.available) && <p>El guion identifica un ejercicio sin asientos.</p>}
    <Export dates={dates} table={table} title={mode} workbook={false} />
    <ReportTable table={table} />
  </>
}

function Vat({ dates, mode }: { dates: Dates; mode: '303' | '390' }) {
  const { data } = useBooks()
  const { table, output, input, assessed } = vatReport(data, dates)
  return <>
    {manualVAT(data) && <p className="ac-warning">Este perfil requiere revisión manual del IVA. Se muestran las cuotas de los documentos.
      {' '}<Link to="/cash-vat">Simular criterio de caja</Link></p>}
    <div className="ac-stats">
      <Stat label="IVA devengado" value={output} /><Stat label="IVA deducible" value={input} />
      {assessed !== 0 && <Stat label="Del devengado, autorrepercutido" value={assessed} />}
      <Stat label="Diferencia de cuotas" value={output - input} />
    </div>
    <p>Cuotas por tipo de IVA, incluidas las reversiones. El IVA devengado incluye la autorrepercusión de compras.
      La base del DUA es informativa. Revisa los regímenes especiales, saldos anteriores y ajustes por separado.</p>
    <Export dates={dates} table={table} title={mode} workbook={false} />
    <ReportTable table={table} />
    <Link className="ac-screen" to="/registers">Consultar los libros de IVA e IRPF</Link>
  </>
}

function Payments({ dates, choices, assign }: {
  dates: Dates; choices: Choices; assign: (key: string, value: Classification) => void
}) {
  const { data } = useBooks()
  const { total, items, other, table } = paymentTaxes(data, dates, choices)
  return <>
    <div className="ac-stats">
      <Stat label="Asignado al 111" value={total('111')} />
      <Stat label="Asignado al 115" value={total('115')} />
      <Stat label="Pendiente de clasificar" value={total('Pendiente')} />
    </div>
    <p>Clasifica cada retención practicada en un pago de la cuenta 4751. Comprueba con tu asesoría si corresponde
      al 111, al 115 o a otro supuesto. Cada reversión comparte la clasificación del pago original.</p>
    <p className="ac-warning">La selección solo se conserva en esta pestaña. Exporta el CSV o imprime el informe antes de cerrarla.</p>
    {!!other && <p>Apuntes de 4751 ajenos a cobros y pagos excluidos del reparto · {other}. <Link to="/ledger/4751">Revisar el Mayor</Link></p>}
    <Export dates={dates} table={table} title="111-115" workbook={false} />
    {!items.length ? <Empty>No constan retenciones practicadas en pagos durante este trimestre.</Empty> :
      <div className="ac-table"><table>
        <thead><tr>{table.headings.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{items.map(({ key, entry, amount, label, model }, i) => <tr key={entry.id + key}>
          <td>{formatDate(entry.date)}</td><td><Link to={'/journal/' + entry.id}>{entry.seq}</Link></td>
          <td>{entry.reverses ? 'Reversión' : 'Pago'}</td><td>{label}</td>
          <td><select className="ac-screen" aria-label={'Modelo del apunte ' + (i + 1)} value={model}
            onChange={e => assign(key, e.target.value as Classification)}>
            <option>Pendiente</option><option>111</option><option>115</option>
          </select><span className="ac-print">{model}</span></td>
          <td className="ac-num">{eur(amount)}</td></tr>)}</tbody>
      </table></div>}
  </>
}

function Income({ dates, company }: { dates: Dates; company: boolean }) {
  const { data } = useBooks()
  const values = statements(data, dates)
  const { received } = paymentTaxes(data, dates, {})
  const table: Grid = { headings: ['Concepto', 'Importe'], rows: [
    ['Ingresos contables · Grupo 7', values.income], ['Gastos contables · Grupo 6', values.expense],
    ['Resultado contable', values.result],
    ['Amortización contable de fichas', values.postedDepreciation],
    ['Amortización fiscal indicada en fichas', values.fiscalDepreciation],
    ['Retenciones soportadas en cobros · 473', received],
  ] }
  if (company) table.rows.push(['Impuesto contabilizado · 630', values.tax], ['Resultado antes de la cuenta 630', values.result + values.tax])
  return <>
    <p>{company ? 'Punto de partida contable del ejercicio. Revisa las correcciones fiscales, deducciones, pagos previos y bases pendientes.'
      : 'Acumulado desde el 1 de enero hasta el final del trimestre. Revisa los gastos deducibles, las reducciones y los pagos anteriores.'}
      {' '}Las amortizaciones se muestran para contraste. Las retenciones practicadas a terceros se consultan aparte.</p>
    <Export dates={dates} table={table} title={company ? '200' : '130'} workbook={false} />
    {values.available ? <ReportTable table={table} /> : <Empty>No hay asientos de actividad en este periodo.</Empty>}
  </>
}
