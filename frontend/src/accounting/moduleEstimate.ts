import { cents } from './model'
import { csv, type Cell } from './reportData'

export interface ModuleInput {
  name: string
  units: string
  rate: string
}

// Unit counts allow four decimal places. Compute with scaled integers so
// rounding happens exactly once per module before applying manual amounts.
function lineAmount(line: ModuleInput) {
  const match = /^(\d{1,14})(?:[.,](\d{1,4}))?$/.exec(line.units.trim())
  const rate = cents(line.rate)
  if (!match || rate < 0 || !Number.isSafeInteger(rate)) return NaN
  const units = BigInt(match[1] + (match[2] ?? '').padEnd(4, '0'))
  const amount = (units * BigInt(rate) + 5000n) / 10000n
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : NaN
}

export function estimateModules(items: ModuleInput[], reduction: string, adjustment: string) {
  const lines = items.map(item => ({
    name: item.name.trim(), units: item.units.trim().replace('.', ','), rate: cents(item.rate), amount: lineAmount(item),
  }))
  const less = cents(reduction.trim() || '0')
  const correction = cents(adjustment.trim().replace(/^\+(?=\d)/, '') || '0')
  const gross = lines.reduce((acc, item) => acc + item.amount, 0)
  const result = gross - less + correction
  const valid = lines.length > 0 && lines.every(item => item.name.length > 0 && Number.isSafeInteger(item.amount))
    && less >= 0 && [gross, less, correction, result].every(Number.isSafeInteger)
  return { lines, gross, less, correction, result, valid }
}

export function modulesCSV(estimate: ReturnType<typeof estimateModules>, profile: string, activity: string, year: string) {
  if (!estimate.valid || !/^[1-9]\d{3}$/.test(year)) throw Error('Revisa el ejercicio y los importes.')
  const context = [profile, activity, year]
  const rows: Cell[][] = estimate.lines.map(line => [...context, line.name, line.units, line.rate, line.amount])
  rows.push([...context, 'Rendimiento previo', '', '', estimate.gross],
    [...context, 'Reducciones', '', '', -estimate.less],
    [...context, 'Ajustes', '', '', estimate.correction],
    [...context, 'Rendimiento estimado', '', '', estimate.result])
  return csv({ headings: ['Perfil', 'Actividad', 'Ejercicio', 'Módulo', 'Unidades', 'Rendimiento por unidad (€)', 'Importe (€)'], rows })
}
