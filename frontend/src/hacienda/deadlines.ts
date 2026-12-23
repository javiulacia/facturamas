import { calendars } from './calendars'

export interface Deadline {
  from?: string
  to?: string
  debit?: string
  acceptsDebit: boolean
  source: string
  note?: string
}

const aeat = 'https://sede.agenciatributaria.gob.es/Sede/'
const index = aeat + 'calendario-contribuyente.html'
const editions = aeat + 'ayuda/calendario-contribuyente/calendario-contribuyente-'
const companyGuide = aeat + 'ayuda/manuales-videos-folletos/manuales-practicos/manual-sociedades-2025/capitulo-01-cuestiones-generales/presentacion-declaracion-impuesto-sobre-sociedades/plazo-presentar-declaracion.html'
const annualVatGuide = aeat + 'iva/regimenes-tributacion-iva/regimen-especial-declaracion-anual-pequenos-profesionales/funcionamiento-regimen-periodo-liquidacion-pagos-cuenta.html'
const withholding = ['111', '115', '123', '216']
const annualWithholding = ['190', '180', '193', '296']
const withDebit = [...withholding, '100', '130', '131', '200', '202', '303']
const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const iso = (date: Date) => date.toISOString().slice(0, 10)

// LIS art. 124.1. Six calendar months date to date, *then* 25 calendar days.
// Only calculate a due date for a year with a reviewed calendar of public holidays.
function otherClose(year: number, close?: string): Deadline {
  const pending = { source: companyGuide, acceptsDebit: !close }
  const [month, day] = (close ?? '').split('-').map(Number)
  const end = new Date(Date.UTC(year, month - 1, day))
  if (Number.isNaN(end.getTime()) || iso(end) !== year + '-' + close) {
    return { ...pending, note: 'Confirma la fecha de cierre del ejercicio para calcular el plazo.' }
  }
  const sixMonths = month - 1 + 6
  const lastDay = new Date(Date.UTC(year, sixMonths + 1, 0)).getUTCDate()
  const baseDay = Math.min(day, lastDay)
  const from = new Date(Date.UTC(year, sixMonths, baseDay + 1))
  const to = new Date(Date.UTC(year, sixMonths, baseDay + 25))
  while (true) {
    const calendar = calendars[to.getUTCFullYear()]
    if (!calendar) return { ...pending, note: 'Falta el calendario del año de vencimiento para este cierre.' }
    const holiday = calendar.nationalHolidays.some(day => day === iso(to).slice(5))
    if (!holiday && to.getUTCDay() !== 0 && to.getUTCDay() !== 6) break
    to.setUTCDate(to.getUTCDate() + 1)
  }
  return {
    from: iso(from), to: iso(to), source: companyGuide, acceptsDebit: false,
    note: 'Plazo general calculado desde el cierre, seis meses y después 25 días naturales. Comprueba los festivos de tu localidad y la entrada en vigor de la orden del modelo.',
  }
}

/** year is the tax year (closing year for 200). Missing to means no published deadline. */
export function deadline(model: string, year: number, period: string, close?: string): Deadline {
  const pending = { source: index, acceptsDebit: withDebit.includes(model) }
  if (model === '200' && period === 'Anual' && close !== '12-31') return otherClose(year, close)
  if (model === '303' && period === 'Anual' && year === 2027) {
    return {
      source: annualVatGuide, acceptsDebit: true,
      note: 'REDA. Confirma el modelo de la declaración anual y su plazo con la AEAT. Los pagos a cuenta tienen reglas propias.',
    }
  }
  const rollover = period === 'Anual' || period === '4T' || period === '12'
  const filingYear = rollover ? year + 1 : year
  const calendar = calendars[filingYear]
  if (!calendar) return pending
  const edition = editions + filingYear
  const date = (day: string) => filingYear + '-' + day
  function payment(start: string, [to, debit]: [string, string]): Deadline {
    return {
      from: date(start), to: date(to), debit: date(debit), acceptsDebit: true,
      source: edition + '/plazos-presentacion-autoliquidaciones-domiciliacion-bancaria.html',
    }
  }
  function information(start: string, to: string): Deadline {
    const [month, day] = to.split('-').map(Number)
    const name = months[month - 1]
    return {
      from: date(start), to: date(to), acceptsDebit: false,
      source: `${edition}/calendario-anual/${name}/hasta-${day}-${name}.html`,
    }
  }

  if (period === 'Anual') {
    if (model === '100') {
      const [from, to, debit] = calendar.income
      return { ...payment(from, [to, debit]), note: 'Campaña de Renta por Internet.' }
    }
    if (model === '200') return payment('07-01', calendar.companies)
    if (annualWithholding.includes(model)) return information('01-01', calendar.annualWithholding)
    if (model === '390') return information('01-01', calendar.annualVat)
    if (model === '347') return information('02-01', calendar.thirdParties)
  }
  if (model === '202' && /^[1-3]P$/.test(period)) {
    const position = Number(period[0]) - 1
    return payment(['04-01', '10-01', '12-01'][position], calendar.advances[position])
  }

  const quarterly = /^[1-4]T$/.test(period)
  if (!quarterly && !/^(0[1-9]|1[0-2])$/.test(period)) return pending
  const quarter = quarterly ? Number(period[0]) % 4 : 0
  // Position 0 is January of the filing calendar, for December or Q4.
  const position = quarterly ? quarter * 3 : Number(period) % 12
  const start = String(position + 1).padStart(2, '0') + '-01'
  if (model === '349') return information(start, calendar.intraCommunity[position])
  if (withholding.includes(model)) {
    return payment(start, quarterly ? calendar.withholding[quarter] : calendar.monthlyWithholding[position])
  }
  if (quarterly && ['130', '131', '303'].includes(model)) return payment(start, calendar.instalmentsAndVat[quarter])
  if (!quarterly && model === '303') return payment(start, calendar.monthlyVat[position])
  return pending
}
