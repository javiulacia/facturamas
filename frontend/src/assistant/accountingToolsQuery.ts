import type { Dates } from '../accounting/reportData'
import { dates, type Intent } from './domain/sales'

export type Tool = 'vat' | 'result' | 'bank' | 'expense'

function normalized(question: string) {
  return question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[¿?¡!,.:]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function accountingIntent(question: string): Tool | null {
  const text = normalized(question)
  // Invoice filters and draft creation stay with their own tools.
  if (/\b(?:factur\w*|ventas?|presupuestos?|clientes?|sin iva|con iva|mas iva|crea\w*|genera\w*|contabiliza|concilia|registra|liquida|cierra|borra|elimina)\b/.test(text)) return null
  if (/\biva\b/.test(text)) return 'vat'
  if (/\b(?:resultados? contables?|beneficios?|perdidas y ganancias|he ganado|hemos ganado)\b/.test(text)) return 'result'
  const pending = /\b(?:pendientes?|sin|por|faltan?|quedan?|no|aun|todavia)\b/.test(text)
  if (pending && /\b(?:conciliar|conciliad[oa]s?|conciliacion)\b/.test(text)) return 'bank'
  if (pending && /\bgastos?\b/.test(text) && /\b(?:contabilizar|contabilizados?|asientos?|registrar|registrados?)\b/.test(text)) return 'expense'
  return null
}

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const monthPrefix = new RegExp('\\bmes de (?=' + months.join('|') + ')', 'g')
const ordinals = ['primer', 'segundo', 'tercer', 'cuarto']

// A named party, extra condition or comparison must never disappear into a profile-wide answer.
const language = new Set((
  'a al algo ahora aun cual cuales cuanto cuanta cuantas cuantos como con de del el en es esta estan este hay ' +
  'la las lo los me mi mis no nos para por que se sin siguen si son su todavia un una y he hemos ' +
  'consulta consultar dame dime desglosa desglosame desglose ensename explica explicame explicar explicacion favor ' +
  'lista listado muestra muestrame mostrar ver puedes podrias quiero quisiera saber necesito resumen revisa ' +
  'tengo tenemos tuvimos tuve da va llevo llevamos total van sale salio sido fue saberlo gustaria ' +
  'explicarme mostrarme dar decirme desglosar desglosarme hazme haces darme hacer indicame cuentame quedado donde viene ha han ' +
  'calcula calculame calcular haber tener voy puedo podemos verlos tienen tiene queda quedan'
).split(' '))
const pendingWords = 'pendientes pendiente falta faltan queda quedan sigo siguen '
const subjects = {
  vat: 'iva devengado repercutido autorrepercutido deducible soportado neto pagar ingresar devolver saldria toca liquidacion diferencia cuotas cuota tanto tan alto debo trimestral saldo importe tocar hacerle frente hacienda',
  result: 'resultado resultados contable contables beneficio beneficios perdidas ganancias ganado',
  expense: pendingWords + 'gasto gastos contabilizar contabilizado contabilizados registrar registrados registrado asiento asientos',
  bank: pendingWords + 'banco bancos bancario bancaria bancarias bancarios movimiento movimientos conciliar conciliacion conciliado conciliados conciliada conciliadas',
}

// undefined means all pending operations since the books opened. null asks for clarification.
export function accountingPeriod(question: string, tool: Tool): Dates | null | undefined {
  const text = normalized(question)
    .replace(/\b([1-4]t|t[1-4]|q[1-4])(\d{4})\b/g, '$1 $2')
    .replace(/\b([1-4])\s*(?:º|°|er|o)?\s*(?:trimestre|t)\b/g, 'q$1')
    .replace(/\b(?:trimestre|t|q)\s*([1-4])\b/g, 'q$1')
    .replace(/\b(primer|segundo|tercer|cuarto) trimestre\b/g, (_, name) => 'q' + (ordinals.indexOf(name) + 1))
    .replace(/\b(ano|trimestre|mes) (?:pasado|anterior)\b|\b(?:pasado|ultimo|anterior) (ano|trimestre|mes)\b/g, '$1$2previo')
    .replace(/\b(ano|mes|trimestre) (?:actual|en curso)\b/g, '$1')
    .replace(monthPrefix, '')
    .replace(/\bano (19\d{2}|20\d{2})\b/g, '$1')
    .replace(/\b(\d{4})[-/](q[1-4])\b/g, '$1 $2')
    .replace(/\b(q[1-4])[-/](\d{4})\b/g, '$1 $2')
  const vocabulary = new Set(subjects[tool].split(' '))
  const query: Intent = { accion: 'total', estado: 'all', cliente: '', periodo: 'all', anio: null, mes: null, minimo: null }
  for (const word of text.split(' ')) {
    if (language.has(word) || vocabulary.has(word)) continue
    if (/^(?:19|20)\d{2}$/.test(word)) {
      if (query.anio || query.periodo !== 'all') return null
      query.anio = Number(word)
    } else if (word === 'ano' || word === 'anoprevio') {
      if (query.anio || query.periodo !== 'all') return null
      query.periodo = word === 'ano' ? 'year' : 'lastYear'
    } else if (/^q[1-4]$/.test(word) || months.includes(word)) {
      if (query.trimestre || query.mes || !['all', 'year', 'lastYear'].includes(query.periodo)) return null
      if (months.includes(word)) query.mes = months.indexOf(word) + 1
      else query.trimestre = Number(word[1])
    } else if (/^(trimestre|mes)(previo)?$/.test(word)) {
      if (query.anio || query.periodo !== 'all' || query.trimestre || query.mes) return null
      if (word.startsWith('trimestre')) query.periodo = word === 'trimestre' ? 'quarter' : 'lastQuarter'
      else query.periodo = word === 'mes' ? 'month' : 'lastMonth'
    } else return null
  }
  if (query.periodo === 'all' && !query.anio && !query.trimestre && !query.mes) {
    if (tool === 'expense' || tool === 'bank') return undefined
    query.periodo = 'quarter'
  }
  if (tool === 'vat' && !query.trimestre && !['quarter', 'lastQuarter'].includes(query.periodo)) return null
  const { from, to } = dates(query)
  return from && to ? { from, to } : null
}
