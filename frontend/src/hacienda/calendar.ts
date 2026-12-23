import type { Profile } from '../types'
import { deadline } from './deadlines'
import { evaluate, type Answers, type Rule } from './rules'

export const sede = 'https://sede.agenciatributaria.gob.es/Sede/inicio.html'
export const guidance = 'https://sede.agenciatributaria.gob.es/Sede/ayuda/consultas-informaticas/otros-servicios-ayuda-tecnica/datos-censales.html'
export const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
export const order = ['1T','2T','3T','4T','Anual','1P','2P','3P', ...months.map((_, i) => String(i + 1).padStart(2, '0')), 'Por determinar']
export const periodName = (period: string) => {
  if (/^[1-3]P$/.test(period)) return period + ' · ' + ['Abril', 'Octubre', 'Diciembre'][Number(period[0]) - 1]
  return months[Number(period) - 1] ?? period
}
export function displayDate(iso: string) {
  return iso.slice(0, 10).split('-').reverse().join('/')
}

function adjustForStart(rule: Rule, answers: Answers, year: number, period: string): Rule {
  // The start of this activity alone cannot exclude annual personal income,
  // corporate or withholding obligations from other sources.
  const withholding = ['111','115','123','216'].includes(rule.model)
  if ((!withholding && !['130','131','303','349'].includes(rule.model)) || answers.territory !== 'common' ||
      rule.status === 'No aplica' || period === 'Por determinar') return rule
  const month = period === 'Anual' ? 12 : period.endsWith('T') ? Number(period[0]) * 3 : Number(period)
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0,10)
  if (answers.start && answers.start > end) {
    if (withholding) return { ...rule, status: 'Por confirmar',
      why: 'El período es anterior al alta de esta actividad (' + displayDate(answers.start) + '). Comprueba si hubo pagos sujetos por otros motivos.' }
    return { ...rule, status: 'No aplica', missing: undefined,
      why: 'El período terminó antes del alta fiscal indicada para esta actividad (' + displayDate(answers.start) + '). Revisa otras actividades si las hubo.' }
  }
  if (!answers.start && rule.status === 'Aplica') {
    return { ...rule, status: 'Por confirmar', missing: 'start',
      why: rule.why + ' Falta comprobar que ya estabas de alta en este período.' }
  }
  return rule
}

export function calendar(profile: Profile, answers: Answers, year: number) {
  return evaluate(profile, answers, undefined, year).flatMap(rule => rule.periods.map(period => {
    const proposal = adjustForStart(rule, answers, year, period)
    const dates = deadline(rule.model, year, period, rule.close)
    const key = rule.model + '-' + period
    return { ...proposal, key, period, dates }
  })).filter(item => year !== 2025 || item.dates.to?.startsWith('2026-') ||
      item.period === 'Por determinar' || (item.model === '200' && !item.close))
    .sort((a, b) => (a.dates.to ?? '9999').localeCompare(b.dates.to ?? '9999') || a.model.localeCompare(b.model)
      || order.indexOf(a.period) - order.indexOf(b.period))
}
export type CalendarRow = ReturnType<typeof calendar>[number]
