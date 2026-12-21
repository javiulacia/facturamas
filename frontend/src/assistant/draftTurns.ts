import type { Profile } from '../types'
import type { Reply } from './conversation'
import { checkCurrency, draftSchema, mentionedCurrencies, type AssistantDraft, type DraftLine } from './model'

export type Proposal = Extract<Reply, { type: 'proposal' }>
export class DraftPhraseError extends Error {}

function unit(text: string) {
  if (/^(?:por horas?|horas?|tarifa por hora)$/i.test(text)) return 'hours'
  if (/^(?:(?:un )?precio (?:fijo|cerrado)|servicio|fijo|cerrado)$/i.test(text)) return 'service'
}

function requestedUnit(draft: AssistantDraft) {
  if (!draft.cliente || !draft.concepto || draft.horas != null || draft.precioHora != null) return
  return unit(draft.prompt.slice(draft.prompt.lastIndexOf('\n') + 1).replace(/[.!]$/, ''))
}

export function draftQuestion({ kind, draft }: Proposal) {
  if (kind === 'invoice-schedules') return 'Revisa la frecuencia, el importe y las fechas en la programación. Empezará en pausa.'
  if (!draft.cliente) return '¿Para qué cliente es? Dime su nombre o NIF.'
  if (draft.lines && draft.lines.length > 1) {
    const index = draft.lines.findIndex(line => !line.concepto || line.precioHora == null || (!line.precioFijo && line.horas == null))
    if (index >= 0) return 'Faltan datos en la línea ' + (index + 1) + '. Indica su número y el dato que quieres completar.'
    return 'Ya puedes revisar el borrador. Para corregir una línea, indica su número y el cambio.'
  }
  if (!draft.concepto) return '¿Qué concepto incluyo? Puedes decirme solo el nombre del servicio.'
  if (requestedUnit(draft) === 'hours') return '¿Cuántas horas incluyo?'
  if (requestedUnit(draft) === 'service') return '¿Cuál es el precio del servicio sin IVA?'
  if (draft.precioHora == null && draft.horas == null) return '¿Es un precio cerrado o por horas? Indica el importe sin IVA o las horas trabajadas.'
  if (draft.precioHora == null) return '¿Qué tarifa por hora aplico, sin IVA?'
  if (!draft.precioFijo && draft.horas == null) return '¿Cuántas horas incluyo?'
  return 'Ya puedes revisar el borrador. También puedes corregir un dato o indicar el plazo en días.'
}

const smallNumbers = new Map('una dos tres cuatro cinco seis siete ocho nueve diez once doce'
  .split(' ').map((word, i) => [word, i + 1]))
'trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'
  .split(' ').forEach((word, i) => smallNumbers.set(word, i + 13))
smallNumbers.set('media', 0.5)
smallNumbers.set('uno', 1)
smallNumbers.set('un', 1)
smallNumbers.set('cero', 0)

function quantity(value: string) {
  return smallNumbers.get(value) ?? Number(value.replace(',', '.'))
}

// Keep the same decimal conventions as DraftAmounts. Never infer a price from a
// number within a client name, a deadline or an unrecognised multi-line order.
function amount(token: string) {
  if (!/^(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)$/.test(token)) {
    throw Error('¿Cuál es el precio sin IVA? Usa como máximo dos decimales.')
  }
  return Number((/\.\d{3}/.test(token) ? token.replace(/\./g, '') : token).replace(',', '.'))
}

function charge(value: string, draft: AssistantDraft): Partial<DraftLine> | null {
  const match = value.match(/^(?:(precio fijo|precio cerrado|importe|total|precio|tarifa(?: por hora)?|a|por)(?: de| es de)? )?(\d[\d.,]*) *(€|\$|£|[a-z]{3}|euros?|dolares?|libras?)? *(\/ *(?:h|hora)|(?:por|la|cada|a la) hora|en total|fijos?)?(?: (?:sin|mas) iva)?$/)
  if (!match) return null
  const [, prefix = '', raw, currency = '', suffix = ''] = match
  if (currency && !mentionedCurrencies(currency).length) throw Error('Indica el precio en la moneda del perfil.')
  const plain = !prefix && !currency && !suffix
  const requested = requestedUnit(draft)
  if (plain && (requested === 'hours' || (draft.precioHora != null && !draft.precioFijo && draft.horas == null && draft.cliente && draft.concepto))) {
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw Error('Indica las horas con hasta dos decimales.')
    return { horas: quantity(raw) }
  }
  if (plain && !requested && (!draft.cliente || !draft.concepto || draft.horas == null || draft.precioHora != null)) {
    throw Error('¿Es una cantidad de horas o un precio? Añade «horas», «por hora» o «precio fijo».')
  }
  const fixed = /fij|cerrado|total/.test(prefix + suffix)
  const hourly = /tarifa|hora|\//.test(prefix + suffix)
  if ((fixed && (draft.horas != null || hourly || requested === 'hours')) || (hourly && (draft.precioFijo || requested === 'service'))) {
    throw Error('¿Quieres pasar de un precio fijo a horas o al revés? Indica el nuevo tipo de facturación en el formulario.')
  }
  const service = draft.horas == null && requested !== 'hours' && (draft.precioFijo || draft.precioHora == null)
  return { precioHora: amount(raw), precioFijo: fixed || (!hourly && service) }
}

const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const selectLine = '¿Qué línea quieres cambiar? Indica el número y el cambio, por ejemplo «Línea 2, tres horas».'
const mixed = 'Todas las líneas deben usar la misma unidad. Elige horas o precio fijo para el documento.'
const ordinal = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'septima', 'octava', 'novena', 'decima']

function lineOf({ concepto, horas, precioHora, precioFijo }: DraftLine): DraftLine {
  return { concepto, horas, precioHora, precioFijo }
}

// Keep line references outside the editable fields. Reject multiple targets
// rather than applying a change to the first number found in the sentence.
function locate(text: string, count: number) {
  if (count === 1 && !/\bl[ií]nea\b/i.test(text)) return { text, index: 0 }
  const pattern = /\b(?:(?:en|de|a|para) )?(?:la )?(?:linea (?:numero )?(\d+)|(primera|segunda|tercera|cuarta|quinta|sexta|septima|octava|novena|decima)(?: linea)?)\b[,:]?/g
  const refs = [...fold(text).matchAll(pattern)]
  if (!refs.length) return { text, index: count === 1 ? 0 : -1 }
  const [ref] = refs
  const index = ref[1] ? Number(ref[1]) - 1 : ordinal.indexOf(ref[2])
  if (refs.length > 1 || index < 0 || index >= count) throw Error(selectLine)
  const rest = text.slice(0, ref.index) + text.slice(ref.index! + ref[0].length)
  return { text: rest.trim().replace(/\s+/g, ' '), index }
}

function termDays(text: string) {
  const term = text.match(/^(?:(?:dale|ponle|pon|con) )?(?:(?:pago|vencimiento|vence|plazo(?: de pago)?|validez)(?: de| en| a)? |a )?(\d+|[a-z]+) dias?(?: de (?:validez|plazo))?$/)
  if (!term) return
  const days = quantity(term[1])
  if (!Number.isInteger(days)) throw Error('Indica el plazo en días completos.')
  return days
}

function byTime(original: string, draft: AssistantDraft): Partial<DraftLine> | null {
  const value = fold(original)
  const duration = value.match(/^(\d+(?:[.,]\d{1,2})?|[a-z]+) *(?:horas?|hrs?|h)\b(?: y (media|cuarto))?(?: (.*))?$/)
  if (!duration || !Number.isFinite(quantity(duration[1]))) return null
  if (draft.precioFijo || requestedUnit(draft) === 'service') throw Error('El borrador tiene un precio cerrado. Cambia la unidad en el formulario para facturar por horas.')
  const horas = quantity(duration[1]) + (duration[2] === 'media' ? 0.5 : duration[2] ? 0.25 : 0)
  let tail = duration[3] || ''
  const changes: Partial<DraftLine> = { horas }
  const work = tail.match(/^de ([\p{L} ]+?)(?: (a \d.*))?$/u)
  if (work && !/\b(?:para|horas?|importe|precio|tarifa)\b/.test(work[1])) {
    const start = value.length - tail.length + 3
    const concept = original.slice(start, start + work[1].length)
    if (draft.concepto && fold(draft.concepto) !== fold(concept)) {
      throw Error('Ya había otro concepto. Para cambiarlo, indica solo el concepto nuevo.')
    }
    changes.concepto = concept
    tail = work[2] || ''
  }
  if (!tail) return changes
  const price = charge(tail, { ...draft, horas })
  if (price && /^(?:a |tarifa )|\/|por hora|la hora/.test(tail)) return { ...changes, ...price }
  throw new DraftPhraseError('Indica primero las horas y después la tarifa por hora, en mensajes separados.')
}

function additionalLine(text: string, draft: AssistantDraft): DraftLine {
  const blank = { ...draft, concepto: '', horas: null, precioHora: null, precioFijo: false }
  const timed = byTime(text, blank)
  if (timed?.concepto) return lineOf({ ...blank, ...timed })
  const service = text.match(/^(.+?) (?:por|a|con precio fijo de) (\d.*)$/i)
  if (service && !/\d|\b(?:hora|horas|precio|tarifa|total|cliente|para)\b/.test(fold(service[1]))) {
    const price = charge('precio fijo ' + fold(service[2]), blank)
    if (price) return lineOf({ ...blank, concepto: service[1], ...price })
  }
  throw Error('Indica un concepto y su precio. Por ejemplo «Añade otra línea de materiales por 30 euros» o «Añade otra línea de 2 horas de diseño a 40 €/h».')
}

type Change = Proposal | { type: 'client-change'; cliente: string }

// Apply one turn to a validated local proposal, never a saved invoice or a
// repeat. Only the explicit, confirmed change may replace an existing client.
export function continueDraft(profile: Profile, previous: Proposal, text: string, signal: AbortSignal): Change | null {
  signal.throwIfAborted()
  const draft = previous.draft
  if (!profile.id || previous.kind === 'invoice-schedules' || draft.repeat || draft.schedule || draft.sourceTaxId !== undefined) return null
  const message = text.trim()
  const clean = message.normalize('NFC').replace(/\s+/g, ' ').replace(/,? por favor[.!]?$/i, '')
    .replace(/(?<!\.[a-z])[.!]$/i, '').replace(/^(?:perd[oó]n(?:a)?|disculpa|me equivoqu[eé])[,:]? /i, '')
    .replace(/^(?:no,? |y )?(?:mejor|en realidad|corrijo|rectifico)[,:]? /i, '')
    .replace(/^y (?=pago |a \d|vencimiento |precio |tarifa )/i, '')
  if (!clean || /[¿?]/.test(clean)) return null
  const normalized = fold(clean)
  const switchTo = normalized.match(/^(?:que sea |como |cambialo a |pasalo a )?(?:un |una )?(presupuesto|factura)(?: (?:y |con )(.+))?$/)
  if (!switchTo) {
    if (/\b(?:factur\w*|presupuest\w*|programa\w*|cada(?! hora| uno| una| jornada)|ventas?|cobros|pagadas?|pendientes?|banco|contable|clientes|resumen|ingresos|gastos)\b/.test(normalized)) return null
    if (/^(?:y |ahora (?!que sean? )|que (?!sean? )|quien |como |explica|puedes |ayud|solo las |quiero |necesito |repite |faltan |me deben |gracias|hola)/.test(normalized)) return null
    if (/\b(?:prepar\w*|crea\w*|haz\w*|busca\w*|muestra\w*|dime|cuanto\w*|ver|lista|descarga\w*|elimina\w*|borra\w*|guarda\w*|envi\w*|marc[ae]\w*|actualiz\w*)\b/.test(normalized)) return null
  }

  const currency = profile.defaultCurrency || 'EUR'
  checkCurrency(message, currency)
  const lines = draft.lines ?? [lineOf(draft)]
  function update(patch: Partial<AssistantDraft>, kind = previous.kind): Proposal {
    checkCurrency(draft.prompt, currency)
    if (draft.prompt.length + message.length + 1 > 4000) throw Error('Hemos llegado al límite del borrador. Puedes completarlo en el formulario.')
    const next = { ...draft, ...patch }
    const result = draftSchema.safeParse(next)
    if (!result.success) throw Error('Revisa el dato. Las horas deben ser positivas y el plazo debe estar entre 0 y 3650 días.')
    const validated = next.lines?.map(line => {
      const parsed = draftSchema.safeParse({ ...result.data, ...line })
      if (!parsed.success) throw Error('Revisa los importes y las horas de cada línea.')
      return lineOf(parsed.data)
    })
    return { type: 'proposal', kind, draft: { ...result.data, ...(validated && { lines: validated }), prompt: draft.prompt + '\n' + message } }
  }
  function replaceLines(next: DraftLine[]) {
    if (next.length > 20) throw Error('El chat admite hasta 20 líneas. Puedes añadir más en el formulario.')
    if (next.some(line => !!line.precioFijo !== !!next[0].precioFijo)) throw Error(mixed)
    return update({ ...next[0], lines: next })
  }

  if (switchTo) {
    const days = switchTo[2] && termDays(switchTo[2])
    if (switchTo[2] && typeof days !== 'number') throw Error('Indica el tipo y el plazo, por ejemplo «Que sea presupuesto y dale 30 días de validez».')
    return update(typeof days === 'number' ? { vencimientoDias: days } : {}, switchTo[1] === 'factura' ? 'invoices' : 'budgets')
  }
  if (/\b(?:descuentos?|rebaja\w*|descuenta\w*)\b/.test(normalized)) {
    if (!/\d/.test(normalized)) throw Error('¿Qué importe o porcentaje de descuento quieres aplicar? Revisa el importe final antes de cambiar el precio.')
    throw Error('Para aplicar un descuento, indica el precio final sin IVA o ajusta el importe en el formulario.')
  }
  if (/\bjornadas?\b/.test(normalized)) throw Error('Elige jornadas en el formulario. No puedo convertir jornadas en horas.')
  const days = termDays(normalized)
  if (days != null) return update({ vencimientoDias: days })

  const extra = clean.match(/^(?:añade|agrega|incluye|suma|pon) (?:otra|una(?: nueva)?) l[ií]nea(?: de| para|:)? (.+)$/i)
  if (extra) {
    if (!draft.concepto) throw Error('Indica primero el concepto de la primera línea.')
    return replaceLines([...lines, additionalLine(extra[1], draft)])
  }
  const each = normalized.match(/^(?:son )?(\d+(?:[.,]\d{1,2})?|[a-z]+) horas? (?:de |para )?cada un[ao]$/)
  if (each) {
    const horas = quantity(each[1])
    if (draft.precioFijo || !Number.isFinite(horas)) throw Error('Revisa las horas y la unidad del documento.')
    if (lines.length > 1) return replaceLines(lines.map(line => ({ ...line, horas })))
    const concepts = draft.concepto.split(/ y /i)
    if (concepts.length !== 2 || draft.precioHora != null || draft.horas != null) throw Error('Indica los dos conceptos en líneas separadas.')
    return replaceLines(concepts.map(concepto => ({ concepto, horas, precioHora: null, precioFijo: false })))
  }

  const client = clean.match(/^(?:(?:(?:es |era )?para (?:el cliente )?)|(?:el )?(?:cliente|nif)(?: es)?[: ]+|(?:cambia|corrige|pon) (?:el )?cliente (?:a|por) )(.+)$/i)?.[1]?.trim()
  if (client && !/[€£$%]|\b(?:horas?|dias?|euros?|precio|tarifa|iva|importe)\b/.test(fold(client))) {
    if (client.length > 250) throw Error('Indica un nombre o NIF de hasta 250 caracteres.')
    if (draft.cliente && draft.cliente.toLowerCase() !== client.toLowerCase()) return { type: 'client-change', cliente: client }
    return update({ cliente: client })
  }
  const target = locate(clean, lines.length)
  const original = target.text
    .replace(/^(?:cambia|corrige|pon|modifica) (?:el |la |las )?(precio|tarifa|concepto|cantidad|horas|vencimiento) (?:a|por) /i, '$1 ')
    .replace(/^(?:cambia|corrige|pon|modifica) (?:a |por )?/i, '')
    .replace(/^(?:ahora )?que sean? /i, '')
    .replace(/^a (?=\d+(?:[.,]\d+)? horas?\b)/i, '')
  const value = fold(original)
  const index = target.index
  const active = { ...draft, ...lines[index] }
  function edit(patch: Partial<DraftLine>) {
    if (index < 0) throw Error(selectLine)
    if (!draft.lines) return update(patch)
    return replaceLines(lines.map((line, i) => i === index ? { ...line, ...patch } : line))
  }
  if (draft.cliente && draft.concepto && draft.horas == null && draft.precioHora == null && unit(value)) return update({})
  const deadline = termDays(value)
  if (deadline != null) return update({ vencimientoDias: deadline })

  const more = value.match(/^(?:suma(?:le)?|anade(?:le)?|agrega(?:le)?) (\d+(?:[.,]\d{1,2})?|[a-z]+) horas?(?: y (media|cuarto))?$/)
  if (more) {
    if (index < 0) throw Error(selectLine)
    const increase = quantity(more[1]) + (more[2] === 'media' ? 0.5 : more[2] ? 0.25 : 0)
    if (active.precioFijo || active.horas == null || !(increase > 0)) throw Error('Indica primero cuántas horas hay en esa línea.')
    if (Math.round(active.horas * 100) / 100 !== active.horas) throw Error('Indica el nuevo total de horas con hasta dos decimales.')
    return edit({ horas: Math.round((active.horas + increase) * 100) / 100 })
  }

  const corrected = value.match(/^(?:(?:al final )?(?:fueron|son|eran)|cantidad|horas) (\d+(?:[.,]\d{1,2})?|[a-z]+)(?: y (media|cuarto))?(?: horas?)?$/)
  if (corrected && Number.isFinite(quantity(corrected[1]))) {
    if (index < 0) throw Error(selectLine)
    if (active.precioFijo) throw Error('El precio es fijo. Indica el nuevo precio del servicio.')
    return edit({ horas: quantity(corrected[1]) + (corrected[2] === 'media' ? 0.5 : corrected[2] ? 0.25 : 0) })
  }
  if (active.precioFijo && /^(?:ahora )?que sean? /i.test(target.text) && /^\d[\d.,]*$/.test(value)) {
    return edit({ precioHora: amount(value) })
  }
  const fixed = value.match(/^(?:(?:pasalo|cambialo) a )?(precio (?:fijo|cerrado) .+)$/)
  if (fixed) {
    const price = charge(fixed[1], { ...active, horas: null, prompt: '' })
    if (price) return edit({ ...price, horas: null })
  }
  const duration = byTime(original, active)
  if (duration) return edit(duration)
  const price = charge(value, active)
  if (price) return edit(price)
  if (/\b(?:iva|retencion|irpf)\b|%/.test(value)) {
    if (/\d/.test(value) && /[€£$]|incluid|con iva/.test(value)) throw Error('Indica el precio sin IVA. Revisa los impuestos en el formulario.')
    return null
  }
  if (/[€£$]|\b(?:horas?|euros?|tarifa|dias?|importe|precio)\b|\dh\b/.test(value)) {
    throw new DraftPhraseError('Dime un solo dato, por ejemplo «8 horas», «65 por hora», «precio fijo 500» o «pago a 30 días».')
  }
  const concept = original.match(/^(?:(?:el )?(?:concepto|servicio)(?: es)?[: ]+|por )(.+)$/i)?.[1]
  if (!/\p{L}/u.test(original) || /^(?:no|si|vale|ok|gracias|hola|ayuda|cancelar|listo|bien|perfecto)$/.test(value)) return null
  if (concept) return edit({ concepto: concept })
  if (!draft.cliente) return update({ cliente: original })
  if (!draft.concepto) return edit({ concepto: original })
  return null
}
