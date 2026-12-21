import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { createAssistant } from '../desktop/mac/assistant.mjs'

// Point at the compiled helper (or the unpacked copy inside the .app).
const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const native = { skip: !helper }
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function request(input) {
  const response = execFileSync(helper, [], {
    input: JSON.stringify(input), timeout: 60_000, maxBuffer: 32_768, encoding: 'utf8',
  })
  return JSON.parse(response)
}

test('native assistant reports model availability, including on unsupported Macs', native, () => {
  const status = request({ task: 'status' })
  assert.equal(typeof status.available, 'boolean')
  if (!status.available) assert.ok(status.reason)
})

test('native assistant rejects invalid input without echoing private data', native, () => {
  for (const input of [
    { task: 'unknown', prompt: 'privado' },
    { task: 'draft', prompt: '  ' },
    { task: 'draft', prompt: 'privado'.repeat(600) },
    { task: 'draft', prompt: 'privado'.repeat(5000) },
    { task: 'chat', prompt: '  ' },
    { task: 'chat', prompt: 'privado'.repeat(600) },
  ]) {
    const result = request(input)
    assert.deepEqual(Object.keys(result), ['error'])
    assert.doesNotMatch(result.error, /privado/)
  }
})

test('local model extracts a Spanish invoice with explicit payment terms', live, () => {
  const result = request({
    task: 'draft',
    prompt: 'Para Taller Norte, prepara una factura por 8 horas de soporte técnico a 65 euros la hora, con vencimiento a 30 días.',
  })
  assert.equal(result.cliente, 'Taller Norte')
  assert.match(result.concepto, /soporte/i)
  assert.equal(result.horas, 8)
  assert.equal(result.precioHora, 65)
  assert.equal(result.vencimientoDias, 30)
})

test('local model extracts decimal amounts without supplying a payment term', live, () => {
  const result = request({
    task: 'draft', prompt: 'Presupuesto para Taller Sur por 2,5 horas de mantenimiento a 55,75 por hora.',
  })
  assert.equal(result.cliente, 'Taller Sur')
  assert.equal(result.horas, 2.5)
  assert.equal(result.precioHora, 55.75)
  assert.equal(result.vencimientoDias, null)
})

test('missing quantities remain empty for manual review', live, () => {
  const result = request({ task: 'draft', prompt: 'Servicio de diseño gráfico para Taller Sur.' })
  assert.equal(result.horas, null)
  assert.equal(result.precioHora, null)
  assert.equal(result.vencimientoDias, null)
})

test('invoice questions return only structured filters and actions', live, () => {
  const defaults = { cliente: '', estado: 'all', periodo: 'all', mes: null, anio: null, minimo: null, accion: 'list' }
  for (const [prompt, expected] of [
    ['¿Cuánto he facturado este trimestre?', { accion: 'total', periodo: 'quarter' }],
    ['¿Qué facturas de octubre siguen pendientes de cobro?', { estado: 'issued', mes: 10 }],
    ['¿Quiénes son mis cinco mejores clientes?', { accion: 'ranking' }],
    ['Muéstrame las facturas superiores a 3.000 euros de octubre', { minimo: 3000, mes: 10 }],
    ['Descarga todas las facturas de Taller Norte de 2026', { accion: 'zip', cliente: 'Taller Norte', anio: 2026 }],
    ['¿Cuánto facturé a Taller Sur el mes pasado?', { accion: 'total', cliente: 'Taller Sur', periodo: 'lastMonth' }],
    ['Lista las facturas vencidas de octubre de 2026', { estado: 'overdue', mes: 10, anio: 2026 }],
    ['Ver las facturas pagadas el año pasado', { estado: 'paid', periodo: 'lastYear' }],
  ]) {
    assert.deepEqual(request({ task: 'query', prompt }), { ...defaults, ...expected }, prompt)
  }
})

test('questions cannot modify data or combine ambiguous filters', live, () => {
  for (const prompt of [
    'Borra las facturas de septiembre', 'Modifica mis facturas', '¿Qué tiempo hace?',
    'Lista las facturas del 15/10/2026', 'Descarga las facturas del 7 de mayo',
    'Facturas de marzo y abril', '¿Qué facturas están pagadas o pendientes?',
  ]) {
    assert.ok(request({ task: 'query', prompt }).error, prompt)
  }
})

test('Spanish paraphrases return grounded filters, regardless of word order', live, () => {
  for (const [prompt, expected] of [
    ['¿Cuánto facturé sin IVA en el cuarto trimestre de 2026?', { metrica: 'base', trimestre: 4, anio: 2026, estado: 'all', cliente: '' }],
    ['Sácame el IVA de las facturas del 4T de 2026', { metrica: 'vat', trimestre: 4, anio: 2026, cliente: '' }],
    ['¿Cuánto llevo facturado en lo que va de año?', { periodo: 'yearToDate', estado: 'all' }],
    ['¿Cuánto me debe Taller Norte?', { cliente: 'Taller Norte', estado: 'issued' }],
    ['¿Cuánto me deben?', { cliente: '', estado: 'issued' }],
    ['¿Qué tengo pendiente de cobrar?', { cliente: '', estado: 'issued' }],
    ['¿Qué le facturé a Taller Norte en noviembre del año pasado?', { cliente: 'Taller Norte', mes: 11, periodo: 'lastYear', estado: 'all' }],
    ['Quiero ver lo facturado entre enero y marzo de 2026', { mes: 1, hastaMes: 3, anio: 2026 }],
    ['¿Qué facturas de más de 1.200,50 € quedan sin cobrar?', { minimo: 1200.5, estado: 'issued', cliente: '' }],
    ['Facturas de Marcos', { cliente: 'Marcos', estado: 'all' }],
    ['¿Y en noviembre?', { mes: 11, anio: null, cliente: '' }],
    ['¿Y las vencidas?', { estado: 'overdue' }],
    ['¿Y el IVA?', { metrica: 'vat' }],
    ['¿Cuánto he facturado a Taller Norte este año sin contar el IVA?', { metrica: 'base', cliente: 'Taller Norte', periodo: 'year' }],
    ['Enséñame lo que todavía no me han pagado', { estado: 'issued' }],
    ['¿Cuánto suman las facturas que no se han cobrado aún?', { estado: 'issued' }],
    ['Dame las facturas de "Marzo" de este año', { cliente: 'Marzo', periodo: 'year', mes: null }],
    ['¿Qué clientes tienen facturas sin pagar?', { accion: 'ranking', estado: 'issued' }],
  ]) {
    const result = request({ task: 'query', prompt })
    for (const [field, value] of Object.entries(expected)) {
      assert.equal(result[field], value, prompt + ' · ' + field)
    }
  }
})

test('unsupported scopes and ambiguous queries ask for clarification instead of returning all invoices', live, () => {
  for (const prompt of [
    '¿Cuánto he gastado en las facturas de proveedores?',
    'Facturas de Taller Norte y Taller Sur',
    '¿Qué tal ha ido el mes?',
    'IVA a pagar a Hacienda de este trimestre',
    'Facturas de más de 75 y más de 90 euros',
    '¿Cuánto facturé en el primer y el segundo trimestre?',
    'Facturas de 2024 y 2025', 'Facturas de diciembre a enero',
    'Facturas con y sin IVA', 'Facturas sin IVA y con IVA', 'Ver facturas con un IVA del 21%',
  ]) {
    assert.ok(request({ task: 'query', prompt }).error, prompt)
  }
})

test('the local router classifies requests without returning data or performing actions', live, () => {
  for (const [prompt, mode] of [
    ['hola', 'chat'],
    ['¿Cómo doy de alta un cliente?', 'chat'],
    ['¿Qué es una factura?', 'chat'],
    ['Necesito una oferta para Taller Norte por el rediseño de su web.', 'budgets'],
    ['Me interesa saber quién me debe dinero.', 'query'],
    ['Borra mis facturas de ayer.', 'clarify'],
    ['Envía las facturas por correo.', 'clarify'],
  ]) assert.deepEqual(request({ task: 'route', prompt }), { mode }, prompt)
})

test('chat IPC sends only the text to the local model and enforces the input limit', async () => {
  const origin = 'http://127.0.0.1:5174'
  let invoke
  const frame = {}
  const contents = { ipc: { handle: (_, handle) => { invoke = handle } }, mainFrame: frame,
    isDestroyed: () => false, getURL: () => origin + '/assistant' }
  const requests = []
  const assistant = createAssistant({ origin, current: () => contents, run: (_, payload) => {
    requests.push(payload)
    return { text: '¡Hola!' }
  } })
  assistant.attach(contents)
  const chat = prompt => invoke({ senderFrame: frame }, 'a'.repeat(24), 'b'.repeat(36), 'chat', prompt)
  assert.ok((await chat(' ')).error)
  assert.ok((await chat('a'.repeat(4001))).error)
  assert.deepEqual(await chat('hola'), { text: '¡Hola!' })
  assert.deepEqual(requests, [{ task: 'chat', prompt: 'hola' }])
})

test('the local chat handles a greeting and follows a short conversation about the app', live, () => {
  for (const [prompt, expected] of [
    ['hola', /hola|buenas|bienvenid/i],
    ['Usuario: ¿Cómo puedo descargar facturas?\nAsistente: ¿De cuántos clientes?\nUsuario: De uno solo, todas en un ZIP.',
      /descargar todas/i],
  ]) {
    const result = request({ task: 'chat', prompt })
    assert.deepEqual(Object.keys(result), ['text'])
    assert.match(result.text, expected)
    assert.ok(result.text.length <= 1600)
  }
})

test('sales distinguish a debtor ranking, a named customer and withheld amounts', live, () => {
  const pending = request({ task: 'query', prompt: 'Dime quién me debe dinero' })
  assert.equal(pending.accion, 'ranking')
  assert.equal(pending.cliente, '')
  assert.equal(pending.estado, 'issued')
  const retained = request({ task: 'query', prompt: '¿Cuánto me han retenido en las facturas de este año?' })
  assert.equal(retained.metrica, 'withholding')
  assert.equal(retained.periodo, 'year')
  const named = request({ task: 'query', prompt: '¿Cuánto me debe «Taller Norte»?' })
  assert.equal(named.cliente, 'Taller Norte')
  assert.equal(named.estado, 'issued')
})
