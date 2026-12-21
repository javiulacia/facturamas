import { afterEach, expect, test, vi } from 'vitest'
import { apiClient } from '../services/api'
import { consult, followUp, refineQuestion, reportContinuation } from './reports'
import { dates, singleCustomer, type Intent, type ReportItem } from './domain/sales'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.invoicesDesktop
})

test('calendar periods cross year and leap day boundaries', () => {
  const now = new Date(2026, 0, 3)
  const range = (periodo: Intent['periodo']) => dates({ periodo } as Intent, now)
  expect(range('lastQuarter')).toEqual({ from: '2025-10-01', to: '2025-12-31' })
  expect(range('month')).toEqual({ from: '2026-01-01', to: '2026-01-31' })
  expect(range('lastYear')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  expect(dates({ periodo: 'all', mes: 2, anio: 2024 } as Intent, now).to).toBe('2024-02-29')
  expect(range('all')).toEqual({})
})

test('ZIP requires a single customer in the result', () => {
  const item = (taxId: string) => ({ client: { name: 'Taller', taxId } } as ReportItem)
  expect(singleCustomer([])).toBeNull()
  expect(singleCustomer([item('A'), item('B')])).toBeNull()
  expect(singleCustomer([item('A'), item('A')])?.taxId).toBe('A')
})

test('named quarters, month ranges, elapsed periods and previous-year months use local calendar dates', () => {
  const now = new Date(2026, 11, 21)
  const span = (parts: Partial<Intent>) => dates({ periodo: 'all', ...parts } as Intent, now)
  expect(span({ trimestre: 4, anio: 2025 })).toEqual({ from: '2025-10-01', to: '2025-12-31' })
  expect(span({ mes: 2, hastaMes: 4, anio: 2024 })).toEqual({ from: '2024-02-01', to: '2024-04-30' })
  expect(span({ mes: 11, periodo: 'lastYear' })).toEqual({ from: '2025-11-01', to: '2025-11-30' })
  expect(span({ periodo: 'yearToDate' })).toEqual({ from: '2026-01-01', to: '2026-12-21' })
  expect(span({ periodo: 'quarterToDate' })).toEqual({ from: '2026-10-01', to: '2026-12-21' })
  expect(span({ periodo: 'monthToDate' })).toEqual({ from: '2026-12-01', to: '2026-12-21' })
})

const profile = 'a'.repeat(24)
const prior: Intent = { accion: 'list', cliente: 'Taller Sur', estado: 'paid', periodo: 'all', mes: 10, anio: 2025,
  metrica: 'total', minimo: 125, moneda: 'EUR' }
const empty = { data: { items: [], totals: [], ranking: [] } }

test.each([
  ['en noviembre', { mes: 11 }],
  ['Lo de noviembre', { mes: 11 }],
  ['Las de noviembre, por favor', { mes: 11 }],
  ['las pendientes', { estado: 'issued' }],
  ['Solo los que me deben', { estado: 'issued' }],
  ['¿Y cuáles están vencidas?', { estado: 'overdue' }],
  ['¿Y el IVA?', { metrica: 'vat' }],
  ['sin IVA', { metrica: 'base' }],
  ['de Taller Norte', { cliente: 'Taller Norte' }],
  ['del cliente Peña', { cliente: 'Peña' }],
  ['de «Mayo»', { cliente: 'Mayo' }],
  ['de «Todos los clientes»', { cliente: 'Todos los clientes' }],
  ['del trimestre anterior', { periodo: 'lastQuarter', mes: null, anio: null }],
  ['el segundo trimestre', { trimestre: 2, mes: null }],
  ['en febrero de 2024', { mes: 2, anio: 2024 }],
  ['solo cobradas', { estado: 'paid' }],
  ['de todos los clientes', { cliente: '' }],
  ['Ahora las de todos los clientes', { cliente: '' }],
  ['todos los estados', { estado: 'all' }],
  ['todas las fechas', { mes: null, anio: null }],
  ['¿Y sin el filtro de fechas?', { mes: null, anio: null }],
] as const)('a short reply changes just the selected filters: %s', async (question, changes) => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const signal = new AbortController().signal
  expect(reportContinuation(question)).toBe(true)
  const answer = await consult(profile, question, signal, prior)
  expect(answer.query).toEqual({ ...prior, ...changes })
  expect(get).toHaveBeenCalledExactlyOnceWith('/reports/invoices', expect.objectContaining({
    headers: { 'X-Profile-Id': profile }, signal,
  }))
})

test('an explicit fragment cannot acquire unrelated filters from the model', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const assistant = vi.fn(async () => ({ ...prior, cliente: 'Otro', estado: 'overdue', mes: 9, minimo: 1, accion: 'zip' }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  const signal = new AbortController().signal
  const answer = await consult(profile, '¿Y el IVA?', signal, prior)
  expect(answer.query).toEqual({ ...prior, metrica: 'vat' })
  expect(get).toHaveBeenCalledExactlyOnceWith('/reports/invoices', expect.objectContaining({
    params: { client: 'Taller Sur', status: 'paid', metric: 'vat', min: 125, from: '2025-10-01', to: '2025-10-31' },
  }))
})

test('the verified reference anchors follow-up dates across a change of year and profile', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 31))
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const signal = new AbortController().signal
  const result = await consult(profile, 'este trimestre', signal, prior)
  vi.setSystemTime(new Date(2027, 0, 1))
  const next = await consult(profile, 'solo las pendientes', signal, result.reference)
  expect(next.reference.resolved).toEqual({ profileId: profile, from: '2026-10-01', to: '2026-12-31' })
  const month = await consult(profile, '¿Y en noviembre?', signal, next.reference)
  expect(month.reference.resolved.from).toBe('2026-11-01')
  const earlier = await consult(profile, 'del trimestre anterior', signal, next.reference)
  expect(earlier.reference.resolved.from).toBe('2026-07-01')
  await expect(consult('b'.repeat(24), 'sin IVA', signal, month.reference)).rejects.toThrow('Perfil')
  expect(get).toHaveBeenCalledTimes(4)
})

test('preserves the client and metric through several filter changes and an explicit follow-up', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const signal = new AbortController().signal
  let filters = prior
  for (const text of ['de Taller Norte', 'sin IVA', 'en noviembre', 'las pendientes']) {
    filters = (await consult(profile, text, signal, filters)).query
  }
  const next = { accion: 'list', cliente: '', estado: 'all', periodo: 'year', mes: null, anio: null, minimo: null } as const
  const assistant = vi.fn(async () => next)
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  expect(reportContinuation('¿Y este año?')).toBe(true)
  const answer = await consult(profile, '¿Y este año?', signal, filters)
  expect(assistant).toHaveBeenCalledExactlyOnceWith(profile, expect.any(String), 'query', '¿Y este año?')
  expect(answer.query).toEqual({ ...prior, periodo: 'year', mes: null, anio: null,
    cliente: 'Taller Norte', estado: 'issued', metrica: 'base' })
})

test('does not treat greetings, new questions, unsupported filters or drafts as report fragments', () => {
  for (const text of ['hola', '¿Y tú?', 'Y ahora, ¿qué tal?', 'Ahora quiero un presupuesto', 'Ahora, ¿cuánto facturé?']) {
    expect(followUp(text), text).toBe(false)
  }
  for (const text of ['Hola', '¡Buenos días!', 'Gracias', 'de nada', 'de acuerdo', '¿Y tú?',
    'Crea una factura', 'Factura de Taller Norte', 'para Taller Norte', 'de 8 horas', 'del cliente',
    'en noviembre y diciembre', 'de enero a marzo', 'de las facturas de ayer', 'de más de 100 €', 'de 750', 'de quién',
    '¿Cuánto facturé sin IVA?', '¿Qué IVA tengo que pagar?', 'del mes pasado para Taller Norte']) {
    expect(reportContinuation(text), text).toBe(false)
  }
  const next: Intent = { cliente: '', estado: 'all', accion: 'total', periodo: 'all', mes: null, anio: null, minimo: null }
  expect(refineQuestion('Ahora, ¿cuánto he facturado?', next, prior)).toEqual(next)
  expect(refineQuestion('¿Cuánto facturé sin IVA?', next, prior)).toEqual(next)
})

test('keeps cancelled fragments and invalid native replies away from the reports endpoint', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const controller = new AbortController()
  controller.abort()
  await expect(consult(profile, 'en noviembre', controller.signal, prior)).rejects.toThrow()
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true,
    assistant: async () => ({ error: 'Indica un solo periodo.' }) }
  await expect(consult(profile, '¿Y en noviembre y diciembre?', new AbortController().signal, prior))
    .rejects.toThrow('Indica un solo periodo.')
  expect(get).not.toHaveBeenCalled()
})

test('unsupported line filters never become client names or silently broaden the sales report', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue(empty)
  const signal = new AbortController().signal
  for (const text of ['Suma las facturas de mantenimiento que pasen de 200 €', 'de soporte', 'Ventas por concepto',
    'Busca facturas que incluyan «proyecto» en la descripción']) {
    await expect(consult(profile, text, signal, prior)).rejects.toThrow('concepto')
  }
  expect(get).not.toHaveBeenCalled()
  const result = await consult(profile, 'de «Soporte»', signal, prior)
  expect(result.query.cliente).toBe('Soporte')
})

test('cross-checks ranking totals by currency against the invoices', async () => {
  const client = { name: 'Taller Sur', taxId: 'DEMO' }
  const total = { currency: 'EUR', amount: 150, count: 1 }
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
    items: [{ profileId: profile, client, currency: 'EUR', status: 'paid', grandTotal: 150, issueDate: '2025-11-05' }],
    totals: [total], ranking: [{ ...total, client, amount: 149.99 }],
  } })
  await expect(consult(profile, 'en noviembre', new AbortController().signal, { ...prior, accion: 'ranking' }))
    .rejects.toThrow('no coincide')
})
