import { expect, it } from 'vitest'
import type { Profile } from '../types'
import { continueDraft, DraftPhraseError, draftQuestion } from './draftTurns'
import type { Proposal } from './domain/documents'

const profile = { id: 'a'.repeat(24), defaultCurrency: 'EUR' } as Profile
const signal = new AbortController().signal
const initial: Proposal = {
  type: 'proposal', kind: 'invoices',
  draft: { prompt: 'Quiero una factura', cliente: '', concepto: '', precioHora: null, precioFijo: false, horas: null, vencimientoDias: null },
}
function send(previous: Proposal, text: string) {
  const next = continueDraft(profile, previous, text, signal)
  if (next?.type !== 'proposal') throw Error('Se esperaba una propuesta para «' + text + '»')
  return next
}
const named = send(initial, 'para Taller Norte')
const service = send(named, 'soporte')
const hourly = send(service, '8 horas')

it('continúa el mismo borrador por turnos y admite correcciones sin modificar la versión anterior', () => {
  expect(draftQuestion(initial)).toContain('cliente')
  expect(draftQuestion(named)).toContain('concepto')
  expect(draftQuestion(service)).toContain('precio cerrado')
  expect(draftQuestion(hourly)).toContain('tarifa')
  const complete = send(hourly, 'a 65 €/h')
  const updated = ['mejor 6 horas', 'pago a 30 días', 'mejor un presupuesto'].reduce(send, complete)
  expect(updated).toMatchObject({ kind: 'budgets', draft: {
    cliente: 'Taller Norte', concepto: 'soporte', horas: 6, precioHora: 65, precioFijo: false, vencimientoDias: 30,
  } })
  expect(updated.draft.prompt.split('\n')).toEqual([
    initial.draft.prompt, 'para Taller Norte', 'soporte', '8 horas', 'a 65 €/h', 'mejor 6 horas', 'pago a 30 días', 'mejor un presupuesto',
  ])
  expect(complete.draft).toMatchObject({ horas: 8, vencimientoDias: null })
  expect(draftQuestion(updated)).toContain('revisar')
  expect(send(updated, 'como factura').kind).toBe('invoices')
})

it('permite dar una tarifa antes de las horas y responder a la pregunta concreta con un número', () => {
  const rate = send(service, '55,50 euros la hora')
  expect(draftQuestion(rate)).toContain('Cuántas horas')
  expect(send(rate, '4,5').draft).toMatchObject({ precioHora: 55.5, horas: 4.5, precioFijo: false })
  expect(send(hourly, '60').draft).toMatchObject({ precioHora: 60, horas: 8, precioFijo: false })
  expect(send(service, 'tres horas y media a 70 €/h').draft).toMatchObject({ horas: 3.5, precioHora: 70, precioFijo: false })
})

it('mantiene el concepto, los importes cerrados y el plazo corregido', () => {
  const fixed = ['1.250,50 € sin IVA', 'vencimiento en 15 días', 'mejor 30 días', 'concepto: Diseño web'].reduce(send, service)
  expect(fixed.draft).toMatchObject({ cliente: 'Taller Norte', concepto: 'Diseño web', horas: null, precioFijo: true,
    precioHora: 1250.5, vencimientoDias: 30 })
  expect(send(fixed, 'precio fijo 0').draft.precioHora).toBe(0)
  expect(() => send(fixed, '3 horas')).toThrow()
})

it('admite un nombre literal y conserva sus cifras fuera del precio', () => {
  const next = send(initial, 'Estudio Madrid 2025')
  expect(next.draft).toMatchObject({ cliente: 'Estudio Madrid 2025', precioHora: null, horas: null })
  expect(send(initial, 'el NIF es B00000000').draft.cliente).toBe('B00000000')
})

it.each(['300', '1,234 €', '-50 €', '0 horas', 'pago a 3651 días', '3 horas y 5 horas', '30 € con IVA',
  '10 GBP', '65 USD/h', '65 € o 80 €'])('pide aclarar «%s» sin contaminar la propuesta', text => {
  expect(() => send(service, text)).toThrow()
  expect(service.draft).toMatchObject({ cliente: 'Taller Norte', horas: null, precioHora: null })
})

it.each(['hola', '¿Qué puedes hacer?', 'Busca al cliente Estudio Sur', '¿Y en marzo?', 'gastos sin contabilizar',
  'hazme otra factura', 'envía la factura', 'Borra ese cliente', 'y en noviembre', 'IVa del trimestre'])(
  'devuelve al chat «%s» sin convertirlo en cliente o concepto', text => {
    for (const previous of [initial, named]) expect(continueDraft(profile, previous, text, signal)).toBeNull()
  })

it('no continúa propuestas ajenas, canceladas, de historial ni de programación', () => {
  const abort = new AbortController()
  abort.abort()
  expect(() => continueDraft(profile, initial, 'Taller Norte', abort.signal)).toThrow()
  expect(continueDraft({ ...profile, id: undefined }, initial, 'Taller Norte', signal)).toBeNull()
  expect(continueDraft(profile, { ...initial, kind: 'invoice-schedules' }, 'Taller Norte', signal)).toBeNull()
  expect(continueDraft(profile, { ...named, draft: { ...named.draft, sourceTaxId: 'DEMO' } }, 'otra tarifa', signal)).toBeNull()
  expect(() => continueDraft({ ...profile, defaultCurrency: 'USD' }, send(service, '1 €'), '15 días', signal)).toThrow()
})

it('responde a una elección de unidad y espera el dato concreto siguiente', () => {
  const hours = send(service, 'por horas')
  expect(draftQuestion(hours)).toContain('Cuántas horas')
  const complete = send(send(hours, '3,5'), '80')
  expect(complete.draft).toMatchObject({ horas: 3.5, precioHora: 80, precioFijo: false })
  const fixed = send(service, 'precio fijo')
  expect(draftQuestion(fixed)).toContain('precio del servicio')
  expect(send(fixed, '1.000,25').draft).toMatchObject({ horas: null, precioHora: 1000.25, precioFijo: true })
})

it('acepta juntos las horas, un concepto con tildes y la tarifa con una corrección posterior', () => {
  const proposal = send(named, '8h de Diseño gráfico a 75,50 €/h.')
  expect(proposal.draft).toMatchObject({ cliente: 'Taller Norte', concepto: 'Diseño gráfico', horas: 8, precioHora: 75.5 })
  const corrected = send(send(proposal, 'cambia la tarifa a 60'), 'y pago a 15 días')
  expect(corrected.draft).toMatchObject({ concepto: 'Diseño gráfico', horas: 8, precioHora: 60, vencimientoDias: 15 })
})

const quoted = send(hourly, 'a 65 €/h')
const fixed = send(service, 'precio fijo 80')
const multi = send(quoted, 'Añade otra línea de 2 horas de diseño a 40 €/h')

it('corrige las horas en palabras, conserva la tarifa y convierte la propuesta con validez', () => {
  const corrected = send(quoted, 'Perdona, al final fueron seis')
  const result = send(corrected, 'Que sea presupuesto y dale 30 días de validez')
  expect(result).toMatchObject({ kind: 'budgets', draft: {
    cliente: 'Taller Norte', concepto: 'soporte', precioHora: 65, horas: 6, vencimientoDias: 30,
  } })
  expect(result.draft.horas! * result.draft.precioHora!).toBe(390)
  expect(quoted.draft).toMatchObject({ horas: 8, precioHora: 65, vencimientoDias: null })
  expect(send(quoted, 'al final fueron 6').draft.horas).toBe(6)
  expect(send(quoted, 'Ponle diez días').draft.vencimientoDias).toBe(10)
  expect(send(quoted, 'Ahora que sean 50 por hora').draft).toMatchObject({ horas: 8, precioHora: 50 })
})

it('distingue sustitución, suma, importe fijo y conceptos', () => {
  expect(send(quoted, 'Súmale dos horas').draft.horas).toBe(10)
  expect(send(quoted, 'súmale 2 horas').draft.horas).toBe(10)
  expect(send(quoted, 'suma una hora y media').draft.horas).toBe(9.5)
  expect(send(quoted, '6 horas').draft.horas).toBe(6)
  expect(send(quoted, 'tarifa 55,75').draft).toMatchObject({ horas: 8, precioHora: 55.75 })
  expect(send(quoted, 'Pásalo a precio cerrado de 320 euros').draft).toMatchObject({ precioFijo: true, horas: null, precioHora: 320 })
  expect(send(fixed, 'Que sean 220').draft).toMatchObject({ precioFijo: true, precioHora: 220, horas: null })
  expect(send(fixed, 'Corrijo, el concepto es mantenimiento').draft).toMatchObject({ concepto: 'mantenimiento', precioHora: 80 })
  expect(() => send(fixed, 'Súmale dos horas')).toThrow()
})

it.each(['para Taller Sur', 'Me equivoqué, es para Taller Sur', 'cambia el cliente a Taller Sur', 'cliente Taller Sur'])(
  'pide confirmación al cambiar de cliente con «%s» sin trasladar importes', text => {
    expect(continueDraft(profile, multi, text, signal)).toEqual({ type: 'client-change', cliente: 'Taller Sur' })
    expect(multi.draft.cliente).toBe('Taller Norte')
  })

it('añade otra línea y corrige solo la indicada por número u ordinal', () => {
  expect(multi.draft.lines).toEqual([
    { concepto: 'soporte', horas: 8, precioHora: 65, precioFijo: false },
    { concepto: 'diseño', horas: 2, precioHora: 40, precioFijo: false },
  ])
  const second = send(multi, 'Cambia la cantidad de la segunda línea a tres')
  const rate = send(second, 'Línea 2, tarifa 35,50')
  const first = send(rate, 'Súmale dos horas a la primera línea')
  const result = send(first, 'Que sea presupuesto y dale 30 días de validez')
  expect(result.draft.lines).toEqual([
    { concepto: 'soporte', horas: 10, precioHora: 65, precioFijo: false },
    { concepto: 'diseño', horas: 3, precioHora: 35.5, precioFijo: false },
  ])
  expect(result.draft).toMatchObject({ ...result.draft.lines![0], vencimientoDias: 30 })
  expect(multi.draft.lines![1].horas).toBe(2)
  expect(send(multi, 'línea 2: 4 horas').draft.lines![1].horas).toBe(4)
})

it('separa cantidades explícitas por concepto y pregunta si se omite la línea', () => {
  const both = send(send(named, 'soporte y diseño'), 'Son dos horas de cada uno')
  expect(both.draft.lines?.map(line => [line.concepto, line.horas])).toEqual([['soporte', 2], ['diseño', 2]])
  expect(draftQuestion(both)).toContain('línea 1')
  for (const phrase of ['Cambia la cantidad a tres', 'Súmale dos horas', 'dos horas', 'línea 3: 4 horas', 'concepto Instalación']) {
    expect(() => send(multi, phrase)).toThrow('línea')
  }
  expect(() => send(multi, 'línea 2, 0 horas')).toThrow()
  expect(() => send(multi, 'línea 2: tarifa 40 USD')).toThrow('moneda')
})

it('admite servicios sin convertirlos a horas y rechaza mezclar unidades', () => {
  const services = send(fixed, 'Añade otra línea de materiales por 30 euros')
  expect(services.draft.lines![1]).toEqual({ concepto: 'materiales', precioHora: 30, precioFijo: true, horas: null })
  expect(send(services, 'línea 2, precio fijo 123').draft.lines![1].precioHora).toBe(123)
  expect(() => send(fixed, 'Añade otra línea de 2 horas de diseño a 40 €/h')).toThrow('unidad')
  expect(() => send(quoted, 'Añade otra línea de materiales por 30 euros')).toThrow('unidad')
  expect(() => send(quoted, 'Cada jornada son 200 euros')).toThrow('jornadas')
})

it('exige aclarar descuentos y bloquea la conversión de moneda sin recurrir al modelo', () => {
  expect(() => send(fixed, 'Aplica un descuento')).toThrow('importe o porcentaje')
  expect(() => send(fixed, 'Aplica un descuento del 10 %')).toThrow('precio final')
  expect(() => send(fixed, 'En realidad son dólares')).toThrow('moneda')
  expect(() => send(quoted, 'Las horas al final fueron seis')).toThrow(DraftPhraseError)
  expect(() => send(quoted, '65 USD/h')).not.toThrow(DraftPhraseError)
})
