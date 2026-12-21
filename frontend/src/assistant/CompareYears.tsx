import { useCallback, useState } from 'react'
import LoadError from '../components/LoadError'
import { useRead } from '../hooks/useRead'
import { apiClient } from '../services/api'
import type { ComparisonYears } from './comparison'
import type { Report } from './reports'

type Summary = { invoiced: bigint; paid: bigint }
type Comparison = { currency: string; base: Summary; compared: Summary }
type Periods = { profileId: string } & ComparisonYears

async function annual(profileId: string, year: number, signal: AbortSignal) {
  const from = year + '-01-01'
  const to = year + '-12-31'
  const { data } = await apiClient.get<Report>('/reports/invoices', {
    headers: { 'X-Profile-Id': profileId }, params: { from, to }, signal,
  })
  const totals = new Map<string, Summary>()
  for (const invoice of data.items) {
    const cents = Math.round(invoice.grandTotal * 100)
    if (invoice.profileId !== profileId || invoice.issueDate < from || invoice.issueDate > to ||
      !/^[A-Z]{3}$/.test(invoice.currency) || !Number.isSafeInteger(cents) || Math.abs(cents) >= 2 ** 52) {
      throw Error('Informe incorrecto.')
    }
    const summary = totals.get(invoice.currency) ?? { invoiced: 0n, paid: 0n }
    summary.invoiced += BigInt(cents)
    if (invoice.status === 'paid') summary.paid += BigInt(cents)
    totals.set(invoice.currency, summary)
  }
  return totals
}

// Keep cents exact even if the difference between two annual totals is large.
function decimal(value: bigint, signed = false) {
  const absolute = value < 0n ? -value : value
  const sign = value < 0n ? '−' : signed && value > 0n ? '+' : ''
  return sign + (absolute / 100n).toLocaleString('es-ES') + ',' + String(absolute % 100n).padStart(2, '0')
}

function variation(delta: bigint, base: bigint) {
  if (base <= 0n) return '—'
  const magnitude = delta < 0n ? -delta : delta
  const hundredths = (magnitude * 10_000n + base / 2n) / base
  return decimal(delta < 0n ? -hundredths : hundredths, true) + ' %'
}

function Results({ profileId, baseYear, comparedYear }: Periods) {
  const [results, setResults] = useState<Comparison[]>([])
  const read = useCallback(async (signal: AbortSignal) => {
    const [base, compared] = await Promise.all([
      annual(profileId, baseYear, signal), annual(profileId, comparedYear, signal),
    ])
    const currencies = new Set([...base.keys(), ...compared.keys()])
    const zero = { invoiced: 0n, paid: 0n }
    return [...currencies].sort().map(currency => ({
      currency, base: base.get(currency) ?? zero, compared: compared.get(currency) ?? zero,
    }))
  }, [profileId, baseYear, comparedYear])
  const { status, reload } = useRead(read, setResults)
  if (status === 'failed') return <LoadError name="la comparativa anual" retry={reload} />
  if (status === 'loading') return <p role="status">Calculando la variación anual…</p>
  if (!results.length) return <p>Sin facturas emitidas en estos años.</p>
  return <div className="overflow-x-auto">
    <table className="w-full whitespace-nowrap text-right">
      <thead className="bg-gray-50"><tr>
        <th className="text-left">Moneda</th><th className="text-left">Total final</th>
        <th>{baseYear}</th><th>{comparedYear}</th><th>Diferencia</th><th>Variación</th>
      </tr></thead>
      {results.map(({ currency, base, compared }) => <tbody key={currency} className="border-t">
        {(['invoiced', 'paid'] as const).map(key => {
          const delta = compared[key] - base[key]
          const tone = delta < 0n ? 'text-red-700' : delta > 0n ? 'text-emerald-700' : ''
          return <tr key={key}>
            {key === 'invoiced' && <th rowSpan={2} scope="rowgroup" className="text-left">{currency}</th>}
            <th scope="row" className="text-left">{key === 'invoiced' ? 'Facturas emitidas' : 'De ellas, pagadas'}</th>
            <td>{decimal(base[key])}</td><td>{decimal(compared[key])}</td>
            <td className={tone}>{decimal(delta, true)}</td>
            <td className={tone}>{variation(delta, base[key])}</td>
          </tr>
        })}
      </tbody>)}
    </table>
    <p className="mt-2 text-xs text-gray-500">Porcentaje redondeado a dos decimales. El guion indica que el importe de referencia es cero o negativo.</p>
  </div>
}

export default function CompareYears({ profileId, initial }: { profileId: string; initial?: ComparisonYears }) {
  const current = new Date().getFullYear()
  const [baseYear, setBaseYear] = useState(initial?.baseYear ?? current - 1)
  const [comparedYear, setComparedYear] = useState(initial?.comparedYear ?? current)
  const years = Array.from({ length: current - 1899 }, (_, i) => current - i)
  return <section className="space-y-3 rounded-lg bg-white p-4 text-sm shadow">
    <div className="flex flex-wrap items-center gap-4">
      <h2 className="mr-auto font-semibold">Comparativa anual</h2>
      <label>Año de referencia
        <select className="ml-2 border px-2 py-1" value={baseYear} onChange={event => setBaseYear(Number(event.target.value))}>
          {years.map(year => <option key={year}>{year}</option>)}
        </select>
      </label>
      <label>Año a comparar
        <select className="ml-2 border px-2 py-1" value={comparedYear} onChange={event => setComparedYear(Number(event.target.value))}>
          {years.map(year => <option key={year}>{year}</option>)}
        </select>
      </label>
    </div>
    <p className="text-gray-600">Se suma el total final de las facturas, con IVA y descontando las retenciones,
      del 1 de enero al 31 de diciembre de cada año de emisión. La segunda fila incluye las que hoy figuran
      como pagadas, con independencia de la fecha de cobro.</p>
    {baseYear === comparedYear ? <p role="alert">Elige dos años distintos.</p> : <>
      {(baseYear === current || comparedYear === current) &&
        <p className="text-amber-700">{current} está en curso. Sus cifras pueden cambiar hasta el cierre del año.</p>}
      <Results key={[profileId, baseYear, comparedYear].join('-')} profileId={profileId} baseYear={baseYear} comparedYear={comparedYear} />
    </>}
  </section>
}
