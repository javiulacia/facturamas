import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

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
