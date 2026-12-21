import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import type { Profile } from '../types'
import { formatCurrency } from '../utils'
import { quarterTool } from './quarterTools'
import type { QuarterContext } from './domain/lookup'

const profile = { id: 'a'.repeat(24), defaultCurrency: 'EUR' } as Profile
const signal = new AbortController().signal
const ask = (text: string, context?: QuarterContext) => quarterTool(profile, text, signal, context, 'accounting')
const invoice = {
  profileId: profile.id, id: 'sale', currency: 'EUR', issueDate: '2026-01-03', dueDate: '2026-01-10',
  client: { name: 'Ficticio' }, status: 'issued', subtotal: 100, vatAmount: 21, withholdingAmount: 15, grandTotal: 106,
}
const line = (account: string, debit: number, credit = 0) => ({ account, debit, credit })
function sale(id: string, date: string, base: number, vat: number) {
  return {
    id, sourceId: id, date, kind: 'sale', remaining: 0, taxes: [{ vat, deductible: 0 }],
    lines: [line('430', base + vat), line('705', 0, base), line('477', 0, vat)],
  }
}
const books = {
  revision: 1, config: { start: '2025-01-01' }, closed: ['2025-Q4'], pending: [],
  accounts: { 430: 'Clientes', 477: 'IVA', 705: 'Ingresos', 600: 'Gastos', 472: 'Cuotas', 410: 'Proveedor' },
  entries: [
    sale('old', '2025-12-10', 5000, 1050), { ...sale('sale', '2026-01-03', 10000, 2100), remaining: 4001 },
    { id: 'p', date: '2026-01-04', kind: 'purchase', remaining: 1200, taxes: [{ vat: 420, deductible: 420 }],
      lines: [line('600', 2000), line('472', 420), line('410', 0, 2420)] },
  ],
}

function mock(snapshot: unknown = books, invoices: unknown = [invoice]) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async path => {
    if (path === '/accounting') return { data: snapshot }
    if (path === '/invoices') return { data: invoices }
    throw Error('Lectura inesperada')
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 15))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('mantiene los libros y el trimestre entre turnos, también al cambiar de año y al avanzar el reloj', async () => {
  const get = mock()
  const summary = await ask('¿Cómo vamos este trimestre?')
  expect(summary?.quarter).toEqual({ metric: 'overview', period: '2026-Q1', currency: 'EUR' })
  expect(summary?.result.detail).toContain('en curso')
  expect(summary?.result.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: 'Total de facturas', value: formatCurrency(106) }),
    expect.objectContaining({ label: 'Resultado contable', value: formatCurrency(80) }),
  ]))
  vi.setSystemTime(new Date(2026, 10, 25))
  const vat = await ask('¿Y el IVA?', summary?.quarter)
  expect(vat?.quarter).toEqual({ ...summary?.quarter, metric: 'vat' })
  expect(vat?.result.rows).toContainEqual(expect.objectContaining({
    label: 'Diferencia de cuotas', value: formatCurrency(16.8), to: '/quarters/2026-Q1',
  }))
  for (const q of ['Compáralo con el anterior', '¿Qué variación hubo respecto al trimestre anterior?',
    '¿Y comparado con el anterior?', 'Ponlo al lado del trimestre previo']) {
    const reply = await ask(q, vat?.quarter)
    expect(reply?.result.detail).toContain('01/10/2025 – 31/12/2025')
    expect(reply?.result.rows).toContainEqual({
      label: 'Variación de diferencia de cuotas', value: '+' + formatCurrency(6.3) + ' · +60,00 %',
    })
    expect(reply?.result.rows.some(row => row.to === '/quarters/2025-Q4')).toBe(true)
  }
  expect(get.mock.calls.filter(([url]) => url === '/invoices')).toHaveLength(1)
  for (const [, config] of get.mock.calls) expect(config).toEqual({ headers: { 'X-Profile-Id': profile.id }, signal })
})

it('consulta solo con GET y mantiene intactos los documentos, la programación vencida y la numeración', async () => {
  const data = { invoices: [invoice], schedule: { active: true, nextIssueDate: '2026-01-01' }, next: 8 }
  const before = structuredClone(data)
  const post = vi.spyOn(apiClient, 'post').mockImplementation(async () => {
    data.invoices.push({ ...invoice, id: String(data.next++) })
    data.schedule.nextIssueDate = '2026-02-01'
    return { data: {} }
  })
  const get = mock(books, data.invoices)
  const summary = await ask('¿Me haces un resumen de cómo va el trimestre?')
  expect(summary?.quarter.metric).toBe('overview')
  expect(get.mock.calls.map(([url]) => url).sort()).toEqual(['/accounting', '/invoices'])
  expect(post).not.toHaveBeenCalled()
  expect(data).toEqual(before)
})

it('separa monedas, vuelve a leer y compara con una base cero sin inventar un porcentaje', async () => {
  const rows = [invoice, { ...invoice, id: 'usd', currency: 'USD', subtotal: 121, grandTotal: 127 }]
  mock({ ...books, config: null, entries: null }, rows)
  const reply = await ask('Resumen del 1T 2026 en dólares')
  expect(reply?.quarter.currency).toBe('USD')
  expect(reply?.result.rows[0].value).toBe(formatCurrency(121, 'USD'))
  rows[1] = { ...rows[1], subtotal: 160, grandTotal: 166 }
  const compare = await ask('Compáralo con el anterior', reply?.quarter)
  expect(compare?.result.rows[0].value).toBe(formatCurrency(160, 'USD'))
  expect(compare?.result.rows.every(row => !row.value.includes('%'))).toBe(true)
  await expect(ask('¿Y el IVA?', reply?.quarter)).rejects.toThrow('EUR')
})

it('indica que no hay libros y evita restar dos cantidades desconocidas', async () => {
  mock({ ...books, config: null, entries: null })
  const summary = await ask('Resumen del trimestre')
  expect(summary?.result.rows.some(r => r.label === 'IVA de las ventas')).toBe(true)
  const vat = await ask('¿Y el IVA?', summary?.quarter)
  const comparison = await ask('Compáralo con el anterior', vat?.quarter)
  for (const reply of [summary, vat, comparison]) {
    expect(reply?.result.rows.some(r => r.to === '/accounting-setup')).toBe(true)
    expect(reply?.result.rows.some(r => r.label.includes('Diferencia de cuotas'))).toBe(false)
  }
})

it('conserva los avisos del Diario y omite diferencias no verificables en ambos trimestres', async () => {
  mock({ ...books, config: { start: '2025-11-15', vatReview: true }, pending: [{ date: '2026-01-10' }] })
  const vat = await ask('IVA del primer trimestre de 2026')
  const comparison = await ask('Compáralo con el anterior', vat?.quarter)
  expect(comparison?.result.detail).toContain('Periodo parcial')
  expect(comparison?.result.detail).toContain('revisión manual')
  expect(comparison?.result.detail).toContain('pendiente la revisión')
  expect(comparison?.result.rows.some(row => /diferencia de cuotas/i.test(row.label))).toBe(false)
})

it('admite fechas y métricas explícitas y señala el trimestre cerrado', async () => {
  mock()
  for (const q of ['Desglosa el IVA del cuarto trimestre de 2025', '¿En qué situación está el IVA del trimestre pasado?',
    'Explícame el IVA del 4T de 2025', '¿Cuánto IVA tengo que pagar el trimestre anterior?']) {
    const vat = await ask(q)
    expect(vat?.quarter.period).toBe('2025-Q4')
    expect(vat?.result.rows.some(row => row.value === 'Cerrado')).toBe(true)
  }
  const result = await ask('Resultado contable de este trimestre')
  expect(result?.quarter.metric).toBe('result')
  const comparison = await ask('¿Y comparado con el anterior?', result?.quarter)
  expect(comparison?.result.rows).toContainEqual({
    label: 'Variación de resultado contable', value: '+' + formatCurrency(30) + ' · +60,00 %',
  })
  expect((await ask('Compara el IVA del 1T 2026 con el 4T 2025'))?.quarter).toEqual({ metric: 'vat', period: '2026-Q1', currency: 'EUR' })
})

it('usa saldos vivos de todos los periodos en lugar del total del documento', async () => {
  mock()
  for (const q of ['¿Cuánto me queda por cobrar?', '¿Qué tengo pendiente de pago?', 'Saldos pendientes',
    '¿Cuánto hay pendiente de cobro y de pago?', 'Cobros y pagos pendientes']) {
    const result = await ask(q)
    expect(result?.result.detail).toContain('Todos los periodos')
    expect(result?.result.rows.map(r => r.value)).toEqual([40.01, 40.01, 0, 12].map(n => formatCurrency(n)))
  }
})

it('emplea la referencia histórica al cambiar de periodo y descarta referencias caducadas', async () => {
  const get = mock()
  const old = await ask('¿Cuál fue mi resultado contable en el último trimestre?')
  expect(old?.quarter.period).toBe('2025-Q4')
  expect((await ask('¿Y el anterior?', old?.quarter))?.quarter.period).toBe('2025-Q3')
  expect((await ask('¿Cuánto IVA deducible hay en el segundo trimestre de 2026?'))?.quarter.period).toBe('2026-Q2')
  expect((await ask('¿Qué saldo de IVA sale en el 3T de 2026?'))?.quarter.period).toBe('2026-Q3')
  expect(await ask('Compáralo con el anterior', { metric: 'vat', period: '2025-Q9', currency: 'EUR' })).toBeNull()
  expect(get).toHaveBeenCalledTimes(4)
})

it('una clasificación falsa, una pregunta de ayuda o un filtro adicional nunca habilitan una lectura global', async () => {
  const get = mock()
  for (const q of ['Hola', '¿Cómo se consulta el IVA?', '¿Qué es el IVA de este trimestre?', 'IVA de las ventas del trimestre',
    '¿Y el IVA?', 'Compáralo con el anterior', 'IVA del quinto trimestre', 'Resultado contable del mes', 'Resumen de este trimestre de Acme',
    'Saldo de Taller Norte pendiente de pago', '¿Qué facturas están por cobrar?', 'Asiento 3 del trimestre', 'Saldos pendientes en enero',
    'IVA del trimestre y del año', 'Elimina el IVA del trimestre', 'Resumen del trimestre USD y EUR']) {
    expect(await ask(q), q).toBeNull()
  }
  await expect(quarterTool({ ...profile, id: '' }, 'Resumen del trimestre', signal)).rejects.toThrow('perfil')
  expect(get).not.toHaveBeenCalled()
})

it('descarta respuestas inválidas, lecturas de otro perfil y resultados cancelados', async () => {
  const q = 'Resumen del trimestre'
  for (const bad of [null, {}, [{ ...invoice, profileId: 'b'.repeat(24) }], [{ ...invoice, vatAmount: null }]]) {
    mock(books, bad)
    await expect(ask(q)).rejects.toThrow('facturas')
  }
  mock({ revision: 3 })
  await expect(ask(q)).rejects.toThrow('incompleta')
  mock()
  const controller = new AbortController()
  const result = quarterTool(profile, q, controller.signal)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
})
