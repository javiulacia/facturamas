import { describe, expect, it } from 'vitest'
import type { Config } from '../accounting/model'
import type { Profile } from '../types'
import { defaults, evaluate, questions, type Answers, type Rule } from './rules'
import { deadline } from './deadlines'

const personal: Profile = {
  key: 'example', name: 'Ejemplo', type: 'self_employed', isDefault: false, taxId: '',
  address: '', city: '', postalCode: '', country: 'España', email: 'demo@example.org',
  defaultCurrency: 'EUR', defaultVat: 21, defaultWithholding: 15, defaultSeries: 'DEMO',
}
const society: Profile = { ...personal, type: 'company', key: 'example-company' }
const config: Config = { activity: 'Bocetos', plan: 'pgc', regime: 'professional', start: '2026-03-15', yearStart: 1, auto: false, bank: '572' }
const common = { territory: 'common', start: '2025-01-01' }
const q = ['1T', '2T', '3T', '4T']
function rule(rows: Rule[], model: string) {
  const match = rows.find(row => row.model === model)
  if (!match) throw Error(model)
  return match
}
const check = (model: string, answers: Answers, year = 2026) => rule(evaluate(personal, { ...common, ...answers }, undefined, year), model)

describe('Ámbito, actividad y régimen', () => {
  it.each([undefined, 'unknown', 'foral', 'other', 'invalid'])('no aconseja si el territorio es %s', territory => {
    const partial = { territory, income: 'professional', retained: 'yes', vat: 'general', vatPeriod: 'monthly' }
    expect(questions(personal, partial).map(field => field.id)).toEqual(['territory'])
    const rows = evaluate(personal, partial)
    expect(rows.every(r => r.status === 'Por confirmar' && r.missing === 'territory')).toBe(true)
    expect(rule(rows, '303').periods).toEqual(['Por determinar'])
  })
  it('mantiene separadas las figuras jurídicas y no convierte el alta contable en fiscal', () => {
    const local = defaults(personal, config)
    expect(local).toEqual({ activity: 'Bocetos', income: 'professional' })
    expect(defaults(society, config)).toEqual({})
    const company = { ...config, regime: 'company' as const, yearStart: 7 }
    expect(defaults(society, company).close).toEqual('06-30')
    expect(defaults(personal, company)).toEqual({})
    expect(questions(personal, common, config).find(field => field.id === 'income')?.hint).toContain(config.activity)
    expect(questions(personal, common, config).some(field => field.id === 'start')).toBe(true)
    expect(rule(evaluate(personal, common, config), '130').missing).toBe('retained')
    expect(evaluate(society, { ...common, ...local }).some(row => ['100', '130', '131'].includes(row.model))).toBe(false)
    expect(evaluate(personal, common).some(row => ['200', '202'].includes(row.model))).toBe(false)
  })
  it('usa el alta de autónomos para el 100 y remite otros supuestos a comprobación personal', () => {
    expect(check('100', { social: 'yes' }, 2025).status).toBe('Aplica')
    expect(check('100', { social: 'no' }).status).toBe('Por confirmar')
    expect(check('100', {}).missing).toBe('social')
  })
  it.each([
    ['professional', 'no', 'Aplica', 'No aplica'],
    ['professional', 'yes', 'No aplica', 'No aplica'],
    ['professional', 'varies', 'Por confirmar', 'No aplica'],
    ['business', 'yes', 'Aplica', 'No aplica'],
    ['modules', 'yes', 'No aplica', 'Aplica'],
    ['farm', 'yes', 'No aplica', 'No aplica'],
    ['farmModules', 'no', 'No aplica', 'Aplica'],
    ['farmModules', 'yes', 'No aplica', 'No aplica'],
    ['mixed', 'yes', 'Por confirmar', 'Por confirmar'],
    ['unknown', 'yes', 'Por confirmar', 'Por confirmar'],
  ])('actividad %s con umbral del 70 %% %s', (income, retained, direct, objective) => {
    expect(check('130', { income, retained }).status).toBe(direct)
    expect(check('131', { income, retained }).status).toBe(objective)
  })
  it('aplica las excepciones de 2027 solo al ejercicio y actividades correctos, nunca por la fecha de presentación', () => {
    const eligible = { income: 'business', irpf2027: 'exempt' }
    expect(check('130', eligible, 2026)).toMatchObject({ periods: q, status: 'Aplica' })
    expect(check('130', eligible, 2027).status).toBe('No aplica')
    expect(check('130', { income: 'professional', retained: 'no' }, 2027).missing).toBe('irpf2027')
    expect(check('130', { income: 'professional', retained: 'yes' }, 2027).status).toBe('No aplica')
    expect(check('130', { income: 'professional', retained: 'no', irpf2027: 'no' }, 2027).status).toBe('Aplica')
    expect(check('130', { ...eligible, irpf2027: 'automatic' }, 2027).status).toBe('No aplica')
    expect(check('130', { ...eligible, income: 'fishing' }, 2027).status).toBe('Aplica')
    expect(check('130', { ...eligible, income: 'farm', retained: 'no' }, 2027).status).toBe('Aplica')
  })
})

describe('Sociedades', () => {
  it('distingue el cierre distinto de diciembre, la inactividad y los pagos a cuenta', () => {
    const answers = { ...common, corporate: 'ordinary', close: '06-30', advances: 'no' }
    const rows = evaluate(society, answers)
    expect(rule(rows, '200')).toMatchObject({ periods: ['Anual'], close: '06-30', status: 'Aplica' })
    expect(rule(rows, '202')).toMatchObject({ periods: ['1P', '2P', '3P'], status: 'No aplica' })
    expect(rule(evaluate(society, { ...answers, close: '02-30' }), '200')).toMatchObject({ status: 'Por confirmar', missing: 'close' })
    expect(rule(evaluate(society, { ...answers, advances: 'large' }), '202').status).toBe('Aplica')
    expect(rule(evaluate(society, { ...answers, corporate: 'other' }), '202').status).toBe('Por confirmar')
    const split = evaluate(society, { ...answers, advances: 'some', advance1P: 'yes', advance2P: 'no' })
    expect(split.filter(row => row.model === '202').map(row => [row.periods[0], row.status])).toEqual([
      ['1P', 'Aplica'], ['2P', 'No aplica'], ['3P', 'Por confirmar'],
    ])
  })
})

describe('IVA, retenciones e informativas', () => {
  it('separa modelos y plazos aplicables aunque no haya libros, facturas ni certificado', () => {
    const answers = { ...common, income: 'business', vat: 'general', vatPeriod: 'quarterly', sii: 'no',
      withholding: 'yes', rent: 'yes', withPeriod: 'quarterly' }
    const rows = evaluate(personal, answers)
    for (const model of ['111', '115', '130', '303']) {
      expect(rule(rows, model)).toMatchObject({ periods: q, status: 'Aplica' })
      expect(deadline(model, 2026, '4T')).toMatchObject(['111', '115'].includes(model)
        ? { debit: '2027-01-15', to: '2027-01-20' } : { debit: '2027-01-27', to: '2027-02-01' })
    }
    expect(deadline('131', 2026, '4T')).toMatchObject({ debit: '2027-01-27', to: '2027-02-01' })
    for (const model of ['190', '180', '390']) {
      expect(rule(rows, model)).toMatchObject({ periods: ['Anual'], status: 'Aplica' })
    }
  })
  it('limita el SII y las exoneraciones a sus supuestos', () => {
    const monthly = { vat: 'general', vatPeriod: 'monthly', lastVat: 'yes', third: 'yes' }
    expect(check('303', monthly).periods).toHaveLength(12)
    expect(check('347', monthly).status).toBe('No aplica')
    expect(check('390', monthly).status).toBe('No aplica')
    expect(check('390', { ...monthly, lastVat: 'no' }).status).toBe('Aplica')
    const cessation = evaluate(personal, { ...common, ...monthly, lastVat: 'no' })
    expect(cessation.find(row => row.model === '303' && row.periods.includes('12'))?.status).toBe('No aplica')
    expect(cessation.some(row => row.model === '303' && row.status === 'Aplica')).toBe(false)
    expect(check('390', { vat: 'simplified' }).missing).toBe('lastVat')
    expect(check('390', { vat: 'rent', vatPeriod: 'quarterly', lastVat: 'yes' }).status).toBe('No aplica')
    expect(check('303', { ...monthly, vat: 'exempt' }).status).toBe('No aplica')
    expect(check('303', { vat: 'general' })).toMatchObject({ status: 'Por confirmar', missing: 'vatPeriod' })
    expect(check('303', { vat: 'annual' }, 2027)).toMatchObject({ status: 'Por confirmar', periods: ['Anual'] })
    expect(check('303', { vat: 'annual' }, 2026).missing).toBe('vat')
  })
  it('no confunde pagos con retenciones soportadas, ni rentas exentas con ausencia de obligación anual', () => {
    const partial = { income: 'professional', retained: 'yes', withholding: 'exempt', rent: 'some', capital: 'yes', nonresident: 'no', withPeriod: 'monthly' }
    expect(check('111', partial).status).toBe('No aplica')
    expect(check('190', partial).status).toBe('Aplica')
    expect(check('115', partial).status).toBe('Por confirmar')
    expect(check('180', partial).status).toBe('Aplica')
    expect(check('123', partial).periods).toHaveLength(12)
    expect(check('193', partial).status).toBe('Aplica')
    expect(check('216', partial).status).toBe('No aplica')
    expect(check('296', partial).status).toBe('No aplica')
    expect(check('111', { retained: 'yes' }).missing).toBe('withholding')
  })
  it('separa el umbral del 347 y la periodicidad del 349 sin ofrecer 349 anual', () => {
    const data = { sii: 'no', third: 'yes', eu: 'yes', euPeriod: 'monthly' }
    expect(check('347', data).status).toBe('Aplica')
    expect(check('349', data).periods).toHaveLength(12)
    expect(check('349', { ...data, euPeriod: 'quarterly' }).periods).toEqual(q)
    expect(check('349', { ...data, euPeriod: 'change' }).status).toBe('Por confirmar')
    expect(check('349', { ...data, eu: 'no' }).status).toBe('No aplica')
    expect(check('349', { ...data, eu: 'some' }).status).toBe('Por confirmar')
  })
  it('ofrece cada pregunta pendiente en el mismo cuestionario y enlaza únicamente a la sede oficial', () => {
    for (const profile of [personal, society]) {
      for (const answers of [{}, common, { ...common, corporate: 'ordinary', advances: 'some', vat: 'general', income: 'professional', eu: 'yes', withholding: 'yes' }]) {
        const fields = questions(profile, answers, undefined, 2027)
        for (const field of fields) if (field.options) expect(field.options).toContainEqual(['unknown', 'No lo sé'])
        for (const row of evaluate(profile, answers, undefined, 2027)) {
          expect(row.source).toMatch(/^https:\/\/sede\.agenciatributaria\.gob\.es\/Sede\//)
          if (row.missing) expect(fields.map(f => f.id)).toContain(row.missing)
        }
      }
    }
  })
})
