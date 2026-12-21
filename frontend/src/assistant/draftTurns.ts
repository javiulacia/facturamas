import type { Profile } from '../types'
import type { Reply } from './conversation'
import { checkCurrency, draftSchema, mentionedCurrencies, type AssistantDraft } from './model'

export type Proposal = Extract<Reply, { type: 'proposal' }>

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
smallNumbers.set('media', 0.5)

function hours(value: string) {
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

function charge(value: string, draft: AssistantDraft): Partial<AssistantDraft> | null {
  const match = value.match(/^(?:(precio fijo|precio cerrado|importe|total|precio|tarifa(?: por hora)?|a|por)(?: de| es de)? )?(\d[\d.,]*) *(€|\$|£|[a-z]{3}|euros?|dolares?|libras?)? *(\/ *(?:h|hora)|(?:por|la|cada|a la) hora|en total|fijos?)?(?: (?:sin|mas) iva)?$/)
  if (!match) return null
  const [, prefix = '', raw, currency = '', suffix = ''] = match
  if (currency && !mentionedCurrencies(currency).length) throw Error('Indica el precio en la moneda del perfil.')
  const plain = !prefix && !currency && !suffix
  const requested = requestedUnit(draft)
  if (plain && (requested === 'hours' || (draft.precioHora != null && !draft.precioFijo && draft.horas == null && draft.cliente && draft.concepto))) {
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw Error('Indica las horas con hasta dos decimales.')
    return { horas: hours(raw) }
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

// Only complete a pending field or apply a correction that names its field.
// Other questions and new operations must go back to the chat router.
export function continueDraft(profile: Profile, previous: Proposal, text: string, signal: AbortSignal): Proposal | null {
  signal.throwIfAborted()
  const draft = previous.draft
  if (!profile.id || previous.kind === 'invoice-schedules' || draft.repeat || draft.schedule || draft.sourceTaxId !== undefined) return null
  const message = text.trim()
  const original = message.normalize('NFC').replace(/\s+/g, ' ').replace(/,? por favor[.!]?$/i, '')
    .replace(/^(?:no,? |y )?(?:mejor|en realidad|pon|son|eran|corrijo|rectifico)[,:]? /i, '')
    .replace(/^y (?=pago |a \d|vencimiento |precio |tarifa )/i, '')
    .replace(/^(?:cambia|corrige|pon) (?:el |la )?(precio|tarifa|concepto|cliente|vencimiento) (?:a|por) /i, '$1 ')
  if (!original || /[¿?]/.test(original)) return null
  const value = original.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[.!]$/, '')
  const switchTo = value.match(/^(?:que sea |como |cambialo a |pasalo a )?(?:un |una )?(presupuesto|factura)$/)
  if (!switchTo) {
    if (/\b(?:factur\w*|presupuest\w*|programa\w*|cada(?! hora)|ventas?|cobros|pagadas?|pendientes?|banco|contable|clientes|resumen|ingresos|gastos)\b/.test(value)) return null
    if (/^(?:y |ahora |que |quien |como |explica|puedes |ayud|solo las |quiero |necesito |repite |faltan |me deben |gracias|hola)/.test(value)) return null
    if (/\b(?:prepar\w*|crea\w*|haz\w*|busca\w*|muestra\w*|dime|cuanto\w*|ver|lista|descarga\w*|elimina\w*|borra\w*|guarda\w*|envi\w*|cambi\w*|marc[ae]\w*|actualiz\w*)\b/.test(value)) return null
  }

  const currency = profile.defaultCurrency || 'EUR'
  function update(patch: Partial<AssistantDraft>, kind = previous.kind): Proposal {
    checkCurrency(draft.prompt, currency)
    checkCurrency(message, currency)
    if (draft.prompt.length + message.length + 1 > 4000) throw Error('Hemos llegado al límite del borrador. Puedes completarlo en el formulario.')
    const result = draftSchema.safeParse({ ...draft, ...patch })
    if (!result.success) throw Error('Revisa el dato. Las horas deben ser positivas y el plazo debe estar entre 0 y 3650 días.')
    return { type: 'proposal', kind, draft: { ...result.data, prompt: draft.prompt + '\n' + message } }
  }

  if (switchTo) return update({}, switchTo[1] === 'factura' ? 'invoices' : 'budgets')
  if (draft.cliente && draft.concepto && draft.horas == null && draft.precioHora == null && unit(value)) return update({})
  const term = value.match(/^(?:(?:pago|vencimiento|vence|plazo(?: de pago)?|validez)(?: de| en| a)? |a )?(\d+) dias?$/)
  if (term) return update({ vencimientoDias: Number(term[1]) })

  const duration = value.match(/^(\d+(?:[.,]\d{1,2})?|[a-z]+) *(?:horas?|hrs?|h)\b(?: y (media|cuarto))?(?: (.*))?$/)
  if (duration && Number.isFinite(hours(duration[1]))) {
    if (draft.precioFijo || requestedUnit(draft) === 'service') throw Error('El borrador tiene un precio cerrado. Cambia la unidad en el formulario para facturar por horas.')
    const horas = hours(duration[1]) + (duration[2] === 'media' ? 0.5 : duration[2] ? 0.25 : 0)
    let tail = duration[3] || ''
    const changes: Partial<AssistantDraft> = { horas }
    // Keep case and accents from the user's description, and only accept a
    // second number if it is explicitly identified as the hourly rate.
    const work = tail.match(/^de ([\p{L} ]+?)(?: (a \d.*))?$/u)
    if (work && !/\b(?:para|horas?|importe|precio|tarifa)\b/.test(work[1])) {
      const concept = original.slice(value.length - tail.length + 3, value.length - tail.length + 3 + work[1].length)
      if (draft.concepto && draft.concepto.toLowerCase() !== concept.toLowerCase()) {
        throw Error('Ya había otro concepto. Para cambiarlo, indica solo el concepto nuevo.')
      }
      changes.concepto = concept
      tail = work[2] || ''
    }
    if (!tail) return update(changes)
    const price = charge(tail, { ...draft, horas })
    if (price && /^(?:a |tarifa )|\/|por hora|la hora/.test(tail)) return update({ ...changes, ...price })
    throw Error('Indica primero las horas y después la tarifa por hora, en mensajes separados.')
  }
  const price = charge(value, draft)
  if (price) return update(price)
  if (/\b(?:iva|retencion|irpf)\b|%/.test(value)) {
    if (/\d/.test(value) && /[€£$]|incluid|con iva/.test(value)) throw Error('Indica el precio sin IVA. Revisa los impuestos en el formulario.')
    return null
  }
  if (/[€£$]|\b(?:horas?|euros?|tarifa|dias?|importe|precio)\b|\dh\b/.test(value)) {
    throw Error('Dime un solo dato, por ejemplo «8 horas», «65 por hora», «precio fijo 500» o «pago a 30 días».')
  }

  const client = original.match(/^(?:para (?:el cliente )?|(?:el )?(?:cliente|nif)(?: es)?[: ]+)(.+)$/i)?.[1]
  const concept = original.match(/^(?:(?:el )?(?:concepto|servicio)(?: es)?[: ]+|por )(.+)$/i)?.[1]
  if (!/\p{L}/u.test(original) || /^(?:no|si|vale|ok|gracias|hola|ayuda|cancelar|listo|bien|perfecto)$/.test(value)) return null
  if (client) {
    if (draft.cliente && draft.cliente.toLowerCase() !== client.trim().toLowerCase()) {
      throw Error('Para otro cliente, inicia un borrador nuevo. Así evitamos trasladar importes de un cliente a otro.')
    }
    return update({ cliente: client })
  }
  if (concept) return update({ concepto: concept })
  if (!draft.cliente) return update({ cliente: original })
  if (!draft.concepto) return update({ concepto: original })
  return null
}
