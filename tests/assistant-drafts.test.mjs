import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function draft(prompt, task = 'draft') {
  return JSON.parse(execFileSync(helper, [], {
    input: JSON.stringify({ task, prompt }), timeout: 60_000, maxBuffer: 32_768, encoding: 'utf8',
  }))
}

test('hourly drafts work with colloquial phrases, abbreviations, fractions and reordered details', live, () => {
  for (const [prompt, hours, rate] of [
    ['A Taller Norte le he hecho 3 horas y media de soporte a 50 €/h', 3.5, 50],
    ['Factura a Taller Norte 3h de soporte a 65€/h', 3, 65],
    ['A Taller Norte le dediqué ocho horas al soporte, a 65 la hora', 8, 65],
    ['Para Taller Norte: 3,5 horas de soporte. Precio por hora de 70 €', 3.5, 70],
    ['Quiero presupuestar a Taller Norte diez horas de soporte a 55 euros la hora', 10, 55],
    ['Hice dos horas y media de soporte para Taller Norte. La tarifa es de 90 euros por hora', 2.5, 90],
  ]) {
    const result = draft(prompt)
    assert.equal(result.cliente, 'Taller Norte', prompt)
    assert.match(result.concepto, /soporte/i, prompt)
    assert.equal(result.horas, hours, prompt)
    assert.equal(result.precioHora, rate, prompt)
    assert.equal(result.precioFijo, false, prompt)
    assert.equal(result.vencimientoDias, null, prompt)
  }
})

test('amend proposes a literal change without calculating or inventing a quantity', live, () => {
  for (const [prompt, field, value, change] of [
    ['Perdona, al final fueron seis', 'horas', 'seis', 'replace'],
    ['Súmale dos horas', 'horas', 'dos', 'add'],
    ['Déjalo a 75,50 por hora', 'precioHora', '75,50', 'replace'],
    ['El concepto debería decir soporte técnico', 'concepto', 'soporte técnico', 'replace'],
    ['Ahora pon el vencimiento a 45 días', 'vencimientoDias', '45', 'replace'],
    ['Me equivoqué, es para Sierra Verde', 'cliente', 'Sierra Verde', 'replace'],
  ]) {
    assert.deepEqual(draft(prompt, 'amend'), { field, value, change }, prompt)
  }
})

test('amend abstains when a single change cannot be established', live, () => {
  for (const prompt of ['Aplica un descuento', '¿Qué es una factura?', 'En realidad fueron 3 horas a 80 euros',
    'Cambia el importe a -2,50', 'Resta 3 horas']) {
    assert.deepEqual(draft(prompt, 'amend'), { field: 'unknown', value: '', change: 'replace' }, prompt)
  }
})

test('fixed fees preserve the Spanish grouping separator, amount and explicit deadline', live, () => {
  for (const [prompt, amount, term] of [
    ['Hazme una factura de 1.250 € a Taller Norte por la web', 1250, null],
    ['Para Taller Norte, mantenimiento por 1.250,50 € más IVA. Pago a 30 días.', 1250.5, 30],
    ['Para Taller Norte, mantenimiento por 500 EUR cada día 1.', 500, null],
  ]) {
    const result = draft(prompt)
    assert.equal(result.cliente, 'Taller Norte', prompt)
    assert.match(result.concepto, /web|mantenimiento/i, prompt)
    assert.equal(result.precioFijo, true, prompt)
    assert.equal(result.precioHora, amount, prompt)
    assert.equal(result.horas, null, prompt)
    assert.equal(result.vencimientoDias, term, prompt)
  }
})

test('customer names, taxes and payment terms cannot supply a missing price or quantity', live, () => {
  const result = draft('Para Norte 2026, mantenimiento, IVA 21%. Plazo de pago de 30 días.')
  assert.equal(result.horas, null)
  assert.equal(result.precioHora, null)
  assert.equal(result.vencimientoDias, 30)
})

test('ambiguous prices, tax-inclusive totals and multiple lines require clarification', live, () => {
  for (const prompt of [
    'Factura a Taller Norte por 4 horas de consultoría, total 300 €',
    'Para Agencia del Sol, desarrollo web por 1.250,50 € con IVA incluido',
    'Factura a Empresa Azul 3 horas de diseño a 60 €/h y 2 horas de asesoramiento a 90 €/h',
    'Factura 200 € de soporte y 70 € de alquiler para Taller Norte',
    'Factura anual a Taller Norte por -50 €',
  ]) {
    assert.ok(draft(prompt).error, prompt)
  }
})
