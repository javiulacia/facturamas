import { expect, it } from 'vitest'
import type { Profile } from '../types'
import { continueDraft, draftQuestion, type Proposal } from './draftTurns'

const profile = { id: 'a'.repeat(24), defaultCurrency: 'EUR' } as Profile
const signal = new AbortController().signal
const initial: Proposal = {
  type: 'proposal', kind: 'invoices',
  draft: { prompt: 'Quiero una factura', cliente: '', concepto: '', precioHora: null, precioFijo: false, horas: null, vencimientoDias: null },
}
function send(previous: Proposal, text: string) {
  const next = continueDraft(profile, previous, text, signal)
  if (!next) throw Error('Se esperaba una propuesta para «' + text + '»')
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
  '10 GBP', '65 USD/h', '65 € o 80 €', 'para Taller Sur'])('pide aclarar «%s» sin contaminar la propuesta', text => {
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
