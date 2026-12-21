import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { eur } from '../accounting/model'
import { apiClient } from '../services/api'
import { formatCurrency } from '../utils'
import { accountingTool, runAccountingTool } from './accountingTools'

const config = { regime: 'company', start: '2024-01-01' }
const accounts = Object.fromEntries(['129', '400', '430', '472', '477', '600', '705'].map(code => [code, code]))
const line = (account: string, debit: number, credit = 0) => ({ account, debit, credit })
const entries = [
  { id: 's', date: '2025-11-03', kind: 'sale', taxes: [{ vat: 2100, deductible: 0 }],
    lines: [line('430', 12100), line('705', 0, 10000), line('477', 0, 2100)] },
  { id: 'p', date: '2025-12-01', kind: 'purchase', taxes: [{ vat: 420, deductible: 210 }],
    lines: [line('600', 2210), line('472', 210), line('400', 0, 2420)] },
  { id: 'eu', date: '2025-12-31', kind: 'purchase', special: { mode: 'eu' }, taxes: [{ vat: 1050, deductible: 1050 }],
    lines: [line('600', 5000), line('472', 1050), line('477', 0, 1050), line('400', 0, 5000)] },
  { id: 'close', date: '2025-12-31', kind: 'result', taxes: null,
    lines: [line('705', 10000), line('600', 0, 7210), line('129', 0, 2790)] },
]
const pending = [
  { kind: 'expense', id: 'e1', date: '2025-01-14', number: 'E1', currency: 'USD', total: 1456 },
  { kind: 'bank', id: 'b1', date: '2025-12-17', memo: 'Adeudo', currency: 'EUR', total: -1234 },
  { kind: 'bank', id: 'b2', date: '2025-02-29', issue: 'Fecha no válida', currency: 'EUR', total: 0 },
]
const books = { revision: 1, config, accounts, entries, pending: null, closed: null }
const profile = '1234567890abcdef12345678'
const read = (question: string, signal = new AbortController().signal) => runAccountingTool(profile, question, signal)
const mock = (changes = {}) => vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { ...books, ...changes } })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 5))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('las consultas de facturas y las acciones no se convierten en consultas contables', () => {
  for (const q of ['¿Cuánto facturé sin IVA?', 'IVA de las ventas', 'Factura con IVA de 100',
    'Crea una factura', 'Concilia estos movimientos', 'Contabiliza los gastos', 'Cierra el IVA del cuarto trimestre']) {
    expect(accountingTool(q)).toBeNull()
  }
  expect(accountingTool('¿Qué gastos me quedan por contabilizar?')).toBe('Gastos sin contabilizar')
  expect(accountingTool('¿Qué movimientos bancarios siguen sin conciliar?')).toBe('Movimientos sin conciliar')
})

test('consulta local por perfil y trimestre. IVA devengado incluye la autorrepercusión y resta solo el deducible', async () => {
  const get = mock()
  const signal = new AbortController().signal
  const answer = await read('¿Cuánto IVA tengo que pagar el trimestre pasado?', signal)
  expect(get).toHaveBeenCalledExactlyOnceWith('/accounting', { signal, headers: { 'X-Profile-Id': profile } })
  expect(answer.detail).toContain('01/10/2025 – 31/12/2025')
  expect(answer.rows.map(row => row.value)).toEqual([eur(2100), eur(1050), eur(3150), eur(1260), eur(1890), 'Abierto'])
  expect(answer.rows.slice(-1)[0].to).toBe('/quarters/2025-Q4')
})

test.each(['¿De dónde sale el IVA del cuarto trimestre de 2025?', '¿Me puedes explicar cómo se calcula el IVA del trimestre pasado?', 'IVA 4T 2025', 'Explícame el IVA del T4 del año pasado',
  'IVA 2025-Q4', 'IVA 4.º trimestre de 2025'])('admite %s', async q => {
  mock()
  expect((await read(q)).rows.slice(-1)[0].to).toBe('/quarters/2025-Q4')
})

test('las anulaciones se clasifican con el asiento original aunque sea de otro periodo', async () => {
  const reversal = { id: 'r', date: '2026-01-01', kind: 'reverse', reverses: 's', taxes: [{ vat: -2100, deductible: 0 }],
    lines: [line('430', 0, 12100), line('705', 10000), line('477', 2100)] }
  mock({ entries: [...entries, reversal] })
  expect((await read('Explícame el IVA de este trimestre')).rows[0].value).toBe(eur(-2100))
})

test('resultado de los grupos 6 y 7 sin duplicar la regularización, con cobertura y pendientes visibles', async () => {
  mock({ config: { ...config, start: '2025-03-01' }, pending: pending.slice(1) })
  const answer = await read('¿Cuál ha sido mi resultado contable en 2025?')
  expect(answer.detail).toContain('Periodo parcial')
  expect(answer.detail).toContain('sin fecha válida')
  expect(answer.rows.map(row => row.value)).toEqual([eur(10000), eur(7210), eur(2790), '2', 'Consultar'])
  expect((await read('Pérdidas y ganancias del mes de noviembre del año pasado')).rows[2].value).toBe(eur(10000))
  expect((await read('¿Cuánto he ganado este mes?')).detail).toContain('01/01/2026 – 31/01/2026')
})

test('si faltan libros, asientos, precisión del mayor o revisión manual, no da una diferencia ficticia', async () => {
  const q = 'Desglosa el IVA del trimestre anterior'
  mock({ config: null })
  expect((await read(q)).rows[0].to).toBe('/accounting-setup')
  mock({ config: { ...config, start: '2026-01-01' } })
  expect((await read(q)).rows).toHaveLength(0)
  for (const [changes, detail] of [
    [{ entries: null, pending }, 'No hay asientos'],
    [{ config: { ...config, vatReview: true } }, 'revisión manual'],
    [{ config: { ...config, regime: 'objective' } }, 'revisión manual'],
    [{ entries: [{ ...entries[0], taxes: [] }] }, 'Mayor'],
  ] as const) {
    mock(changes)
    const answer = await read(q)
    expect(answer.detail).toContain(detail)
    expect(answer.rows.some(row => row.label === 'Diferencia de cuotas')).toBe(false)
  }
})

test('solo trae pendientes del tipo solicitado, mantiene las divisas y separa incidencias y fechas dudosas', async () => {
  mock({ pending, items: [...pending, { kind: 'bank', id: 'matched', date: '2025-12-01' }] })
  const expense = await read('¿Qué gastos me quedan por contabilizar?')
  expect(expense.rows.map(row => row.value)).toEqual(['1', formatCurrency(14.56, 'USD')])
  const bank = await read('Movimientos del banco pendientes de conciliación')
  expect(bank.rows.map(row => row.value)).toEqual(['2', eur(-1234), 'Revisar datos'])
  const month = await read('Movimientos bancarios sin conciliar del mes pasado')
  expect(month.detail).toContain('01/12/2025 – 31/12/2025')
  expect(month.detail).toContain('fecha válida')
  expect(month.rows.map(row => row.to)).toEqual(['/accounting', '/accounting/b1'])
})

test('muestra el número total, limita el detalle y solo crea enlaces internos válidos', async () => {
  mock({ pending: Array(12).fill({ ...pending[0], id: '../../otra-ruta' }) })
  const answer = await read('¿Qué gastos no he contabilizado?')
  expect(answer.detail).toContain('8 de 12')
  expect(answer.rows[0].value).toBe('12')
  expect(answer.rows).toHaveLength(9)
  expect(answer.rows[1].to).toBe('/accounting')
})

test('pide aclarar fechas y filtros ambiguos antes de consultar', async () => {
  const get = mock()
  for (const q of ['IVA de este mes', 'IVA de 2025', 'IVA del quinto trimestre', 'Resultado contable 2024 y 2025',
    'Resultado contable de Acme', 'Gastos sin contabilizar de más de 200 €', 'Movimientos sin conciliar de enero y febrero',
    'Gastos sin contabilizar y movimientos sin conciliar']) {
    expect((await read(q)).rows).toEqual([])
  }
  expect(get).not.toHaveBeenCalled()
})

test('no convierte datos incompletos o importes de precisión dudosa en cifras contables', async () => {
  mock({ entries: [{ ...entries[0], lines: [line('705', 0, Number.MAX_SAFE_INTEGER + 1)] }] })
  await expect(read('Resultado contable de 2025')).rejects.toThrow('Diario')
  mock({ entries: [{ ...entries[0], taxes: [{ vat: null, deductible: 0 }] }] })
  await expect(read('IVA 4T 2025')).rejects.toThrow('Diario')
})

test('falla sin perfil y descarta consultas canceladas antes o después del GET', async () => {
  const get = mock()
  const controller = new AbortController()
  await expect(runAccountingTool('', 'IVA', controller.signal)).rejects.toThrow('perfil')
  controller.abort()
  await expect(read('IVA', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).not.toHaveBeenCalled()
  const active = new AbortController()
  const result = read('IVA', active.signal)
  active.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
})
