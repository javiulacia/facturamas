import { z } from 'zod'
import { request } from './model'

// Only free conversation is eligible for the model's small context window.
// Never serialize report rows, lookup results or the profile into this text.
export type Exchange = { user: string; assistant: string }
const answer = z.object({ text: z.string().trim().min(1).max(1600) })
const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[¡!¿?.,:;…]+/g, ' ').replace(/\s+/g, ' ').trim()

export function smallTalk(question: string) {
  const text = normalize(question)
  if (/^(?:hola+|buenas|hey|hey hola|buen(?:os)? dias?|buenas (?:tardes|noches)|que tal)(?: (?:hola|asistente|facturamas|que tal|como (?:estas|va)|buenos dias|buenas tardes|buenas noches))*$/.test(text)) {
    return '¡Hola! ¿En qué te ayudo hoy? Podemos preparar una factura paso a paso, consultar tus ventas o resolver una duda sobre Facturamas.'
  }
  if (/^(?:ayuda|ayudame|me ayudas|(?:en )?que (?:puedes|sabes|puedo) hacer(?: aqui)?|como (?:funciona esto|funcionas|empiezo|me puedes ayudar)|quien eres|que haces)$/.test(text)) {
    return 'Puedo ayudarte a preparar facturas y presupuestos, buscar clientes o revisar ventas y contabilidad. Por ejemplo, escribe «Quiero hacer una factura» y te iré preguntando los datos que falten.'
  }
  if (/^(?:(?:vale|ok|perfecto|muchas) )?gracias(?: por (?:la |tu )?ayuda)?$/.test(text)) {
    return '¡De nada! Si quieres, seguimos con lo que estabas haciendo.'
  }
  if (/^(?:adios|hasta (?:luego|pronto|manana))$/.test(text)) return '¡Hasta pronto!'
}

export function wantsGuidance(question: string, recent?: Exchange[]) {
  const text = normalize(question)
  // The VAT shortcut and similar requests ask for actual book figures.
  if (/^explicame\b/.test(text) && /\b(?:trimestre|ano|mes|[1-4]t|t[1-4]|20\d\d)\b/.test(text)) return false
  if (recent?.length && /^(?:y (?:si|como|donde|por que|para que)|cuentame mas|dime mas|no (?:lo )?entiendo|me lo explicas|otra vez|ponme un ejemplo)\b/.test(text)) return true
  return /^(?:(?:me )?(?:puedes|podrias) (?:explicar(?:me)?|ayudarme a entender)|explicame|que (?:es|son|significa|diferencia hay)|para que (?:sirve|se usa)|(?:como|donde) (?:puedo|se|hago|creo|creamos|preparo|cre[ae]r|hacer|descargo|descargar|exporto|cambio|anado|busco|encuentro|veo|consulto|funciona)|necesito ayuda|tengo una duda)\b/.test(normalize(question))
}

export function emptyDraft(question: string) {
  const match = normalize(question).match(/^(?:(?:quiero|necesito|quisiera|me gustaria|puedes|podrias|vamos a) )?(?:(?:preparar?|haz|hacer|crear?|generar?|emitir|emite|sacar|montar|redactar)(?:me)? )?(?:un |una )?(?:nuev[ao] )?(factura|presupuesto)(?: nuev[oa])?(?: paso a paso)?(?: por favor)?$/)
  if (match) return match[1] === 'factura' ? 'invoices' : 'budgets'
}

export async function converse(id: string, question: string, signal: AbortSignal, recent: Exchange[] = []) {
  let input = 'Usuario: ' + question
  if (input.length > 4000) input = question
  for (const turn of recent.slice(-4).reverse()) {
    const pair = 'Usuario: ' + turn.user + '\nAsistente: ' + turn.assistant + '\n'
    if (pair.length + input.length > 4000) break
    input = pair + input
  }
  const { text } = await request(id, 'chat', input, answer, signal)
  return { type: 'message' as const, text }
}
