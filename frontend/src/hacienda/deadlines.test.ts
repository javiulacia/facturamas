import { expect, test } from 'vitest'
import { deadline } from './deadlines'

test('el 4T de 2026 lleva los plazos del calendario de presentación de 2027', () => {
  for (const model of ['111', '115', '123', '216']) {
    expect(deadline(model, 2026, '4T')).toMatchObject({
      from: '2027-01-01', to: '2027-01-20', debit: '2027-01-15', acceptsDebit: true,
    })
  }
  for (const model of ['130', '131', '303']) {
    expect(deadline(model, 2026, '4T')).toMatchObject({
      from: '2027-01-01', to: '2027-02-01', debit: '2027-01-27', acceptsDebit: true,
      source: expect.stringContaining('2027/plazos-presentacion'),
    })
  }
  expect(deadline('303', 2025, '4T')).toMatchObject({ to: '2026-01-30', debit: '2026-01-27' })
  expect(deadline('111', 2025, '12')).toMatchObject({ to: '2026-01-20', debit: '2026-01-15' })
})

test('no descuenta automáticamente cinco días ni equipara meses y trimestres', () => {
  expect(deadline('303', 2026, '01')).toMatchObject({ from: '2026-02-01', to: '2026-03-02', debit: '2026-02-25' })
  expect(deadline('303', 2026, '12')).toMatchObject({ to: '2027-02-01', debit: '2027-01-27' })
  expect(deadline('303', 2027, '09')).toMatchObject({ to: '2027-11-02', debit: '2027-10-27' })
  expect(deadline('303', 2027, '3T')).toMatchObject({ to: '2027-10-20', debit: '2027-10-15' })
  expect(deadline('115', 2027, '09')).toMatchObject({ to: '2027-10-20', debit: '2027-10-14' })
  expect(deadline('115', 2027, '3T')).toMatchObject({ to: '2027-10-20', debit: '2027-10-15' })
})

test('campaña por Internet y declaraciones informativas anuales', () => {
  expect(deadline('100', 2025, 'Anual')).toMatchObject({ from: '2026-04-08', to: '2026-06-30', debit: '2026-06-25' })
  expect(deadline('100', 2026, 'Anual')).toMatchObject({ from: '2027-04-06', to: '2027-06-30', debit: '2027-06-25' })
  for (const model of ['180', '190', '193', '296', '390']) {
    expect(deadline(model, 2026, 'Anual')).toMatchObject({
      from: '2027-01-01', to: '2027-02-01', acceptsDebit: false,
      source: expect.stringContaining('2027/calendario-anual/febrero/hasta-1-febrero.html'),
    })
    expect(deadline(model, 2025, 'Anual').to).toBe(model === '390' ? '2026-01-30' : '2026-02-02')
  }
  expect(deadline('347', 2026, 'Anual')).toMatchObject({ from: '2027-02-01', to: '2027-03-01', acceptsDebit: false })
})

test('349 tiene dos vencimientos separados en septiembre y modalidades mensual o trimestral', () => {
  expect(deadline('349', 2026, '07')).toMatchObject({ from: '2026-08-01', to: '2026-09-21', acceptsDebit: false })
  expect(deadline('349', 2026, '08')).toMatchObject({ from: '2026-09-01', to: '2026-09-21', acceptsDebit: false })
  expect(deadline('349', 2027, '07').to).toBe('2027-09-20')
  for (const period of ['12', '4T']) {
    expect(deadline('349', 2026, period)).toMatchObject({ from: '2027-01-01', to: '2027-02-01' })
  }
  expect(deadline('349', 2026, 'Anual').to).toBeUndefined()
})

test('200 aplica el cierre efectivo y distingue fecha calculada de campaña ordinaria', () => {
  expect(deadline('200', 2025, 'Anual', '12-31')).toMatchObject({ to: '2026-07-27', debit: '2026-07-22' })
  expect(deadline('200', 2026, 'Anual', '12-31')).toMatchObject({ from: '2027-07-01', to: '2027-07-26', debit: '2027-07-21' })
  // 30 June + 6 months = 30 December. Day 25 falls on Sunday 24 January.
  expect(deadline('200', 2026, 'Anual', '06-30')).toMatchObject({
    from: '2026-12-31', to: '2027-01-25', acceptsDebit: false, note: expect.stringContaining('calculado'),
  })
  expect(deadline('200', 2026, 'Anual', '08-31')).toMatchObject({ from: '2027-03-01', to: '2027-03-25' })
  expect(deadline('200', 2026, 'Anual', '05-30')).toMatchObject({ from: '2026-12-01', to: '2026-12-28' })
  for (const close of [undefined, '', '12-32', '06-31', '02-29']) {
    expect(deadline('200', 2026, 'Anual', close).to).toBeUndefined()
  }
})

test('202 tiene tres pagos periódicos que no son trimestres', () => {
  expect(deadline('202', 2026, '1P')).toMatchObject({ from: '2026-04-01', to: '2026-04-20', debit: '2026-04-15' })
  expect(deadline('202', 2026, '2P')).toMatchObject({ from: '2026-10-01', to: '2026-10-20', debit: '2026-10-15' })
  expect(deadline('202', 2026, '3P')).toMatchObject({ from: '2026-12-01', to: '2026-12-21', debit: '2026-12-16' })
  expect(deadline('202', 2027, '3P')).toMatchObject({ from: '2027-12-01', to: '2027-12-20', debit: '2027-12-15' })
  expect(deadline('202', 2026, '1T').to).toBeUndefined()
})

test('las dos ediciones solo incluyen fechas publicadas, válidas y con fuentes oficiales', () => {
  for (const year of [2026, 2027]) {
    for (let month = 1; month <= 12; month++) {
      const period = String(month).padStart(2, '0')
      for (const model of ['111', '115', '123', '216', '303', '349']) {
        const filing = deadline(model, month === 12 ? year - 1 : year, period)
        const { from, to, debit, acceptsDebit, source } = filing
        expect(new URL(source).origin).toBe('https://sede.agenciatributaria.gob.es')
        expect(source).toContain(String(year))
        for (const day of acceptsDebit ? [from, to, debit] : [from, to]) {
          expect(day).toBe(new Date(day!).toISOString().slice(0, 10))
          expect(day?.startsWith(String(year))).toBe(true)
        }
        expect(from! < to!).toBe(true)
        if (acceptsDebit) expect(debit! >= from! && debit! < to!).toBe(true)
        else expect(debit).toBeUndefined()
      }
    }
  }
  for (const [model, period] of [
    ['303', '12'], ['111', '4T'], ['349', '12'], ['130', '4T'], ['100', 'Anual'],
    ['200', 'Anual'], ['390', 'Anual'], ['303', 'Anual'], ['115', 'Por determinar'],
  ]) {
    for (const close of ['12-31', '06-30']) {
      const d = deadline(model, 2027, period, close)
      expect([d.from, d.to, d.debit]).toEqual([undefined, undefined, undefined])
    }
  }
})
