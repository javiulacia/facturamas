import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function conversation(prompts) {
  const input = prompts.map((turn, index) => JSON.stringify({
    id: String(index), ...(typeof turn === 'string' ? { prompt: turn } : turn),
  }) + '\n').join('')
  const lines = execFileSync(helper, ['--session'], { input, encoding: 'utf8', timeout: 90_000 })
  const results = []
  const snapshots = []
  for (const line of lines.trimEnd().split('\n')) {
    const { id, partial, result } = JSON.parse(line)
    assert.equal(id, String(results.length))
    if (partial !== undefined) {
      assert.ok(partial.trim() && partial.length <= 1600)
      assert.equal(result, undefined)
      snapshots.push({ id, partial })
    } else results.push(result)
  }
  assert.equal(results.length, prompts.length)
  return { results, snapshots }
}

test('session refuses empty or oversized messages without echoing their contents', { skip: !helper }, () => {
  const { results, snapshots } = conversation(['  ', 'privado'.repeat(600)])
  assert.equal(snapshots.length, 0)
  for (const result of results) {
    assert.ok(result.error)
    assert.doesNotMatch(result.error, /privado/)
  }
})

test('one session streams a greeting and follows download help without requesting a report', live, () => {
  const { results, snapshots } = conversation(['hola', '¿Cómo descargo las facturas de un cliente?', '¿Y si son varias?'])
  assert.deepEqual(results.map(r => r.mode), ['chat', 'chat', 'chat'])
  assert.match(results[0].text, /hola|buenas|bienvenid|ayud/i)
  assert.match(results[1].text, /descargar todas|ZIP/i)
  assert.match(results[2].text, /descarg|ZIP|filtra|cliente/i)
  assert.ok(snapshots.length)
  for (const { id, partial } of snapshots) assert.ok(results[id].text.startsWith(partial))
})

test('one session keeps a sale correction separate from a switch to an estimate', live, () => {
  const { results } = conversation([
    'hola',
    'A Taller Norte le dediqué ocho horas al soporte, a 65 la hora',
    'Perdona, al final fueron seis',
    'Que sea presupuesto y dale 30 días de validez',
  ])
  assert.deepEqual(results.map(r => r.mode), ['chat', 'invoices', 'invoices', 'budgets'])
})

test('one session asks whether to issue or record a payment and continues with guidance', live, () => {
  const { results } = conversation(['Buenas, acabo de empezar con esto', 'Tengo que cobrar un trabajo', '¿Qué datos me hacen falta?'])
  assert.deepEqual(results.map(r => r.mode), ['chat', 'clarify', 'chat'])
  assert.match(results[1].text, /factura.*\?/i)
  assert.ok(results[2].text.trim())
})

test('session resolves customer searches, refinements and resumptions using bounded work context', live, () => {
  const draft = { draft: 'budgets', missing: ['concepto'], customer: 'unverified' }
  const first = 'Mira si tenemos la ficha de Soluciones del Sur'
  const second = 'y si buscas por Costa Sur'
  const history = [{ user: first, assistant: 'Hay varias coincidencias.' }]
  const selected = { ...draft, search: 'one' }
  const { results } = conversation([
    { prompt: first, context: draft },
    { prompt: second, context: { ...draft, search: 'many' }, history },
    { prompt: 'Utiliza ese como destinatario', context: selected,
      history: [...history, { user: second, assistant: 'Hay una coincidencia.' }] },
    { prompt: '¿Dónde nos hemos quedado?', context: { ...draft, customer: 'selected' } },
  ])
  assert.deepEqual(results.slice(0, 3), [
    { mode: 'customer', term: 'Soluciones del Sur', assign: false },
    { mode: 'customer', term: 'Costa Sur', assign: false },
    { mode: 'customer', term: '', assign: true },
  ])
  assert.equal(results[3].mode, 'recap')
  assert.doesNotMatch(results[3].text || '', /Soluciones|Costa|[0-9€]/)
})

test('a replaced worker can reactivate an available task without old turns or account details', live, () => {
  const context = { draft: 'budgets', missing: ['concepto'], customer: 'unverified',
    tasks: ['draft', 'sales', 'quarter'], active: 'quarter' }
  const { results } = conversation([
    { prompt: 'Retoma la consulta de ventas', focus: 'accounting', history: [], context },
    { prompt: 'Quiero volver al presupuesto que estábamos preparando', focus: 'query',
      history: [], context: { ...context, active: 'sales' } },
  ])
  assert.deepEqual(results, [{ mode: 'resume', target: 'sales' }, { mode: 'resume', target: 'draft' }])
})

test('financial report requests retain only explicit arguments from the current question', live, () => {
  const cases = [
    ['¿Cuál es mi rentabilidad operativa en 2025?', { topic: 'profit', year: 2025 }],
    ['Previsión de tesorería', { topic: 'cash' }],
    ['Dime los cobros previstos en los próximos treinta días', { topic: 'cash', days: 30 }],
    ['¿Cuánto cobraré en los próximos 90 días?', { topic: 'cash', days: 90 }],
    ['Concentración de clientes de 2024', { topic: 'customers', year: 2024 }],
    ['Gastos por proveedor en 2025', { topic: 'suppliers', year: 2025 }],
    ['Busca gastos duplicados de 2025', { topic: 'checks', year: 2025 }],
    ['Riesgo de impago', { topic: 'risk' }],
    ['Compara mis ventas de este año con el anterior', { topic: 'annual' }],
    ['Explica el asiento nº 42', { topic: 'entry', sequence: 42 }],
    ['Explícame el último asiento', { topic: 'entry' }],
  ]
  const { results } = conversation(cases.map(([prompt]) => prompt))
  assert.deepEqual(results, cases.map(([, fields]) => ({ mode: 'finance', ...fields })))
})

test('conceptual questions never request financial records', live, () => {
  const questions = [
    '¿Qué es el margen operativo?', '¿Cómo se calcula el riesgo de impago?',
    '¿Qué es la concentración de clientes?', '¿Cómo hago un asiento?',
    '¿Cómo detectar gastos duplicados?', '¿Qué es una comparativa anual?',
  ]
  for (const result of conversation(questions).results) assert.equal(result.mode, 'chat')
})

test('unsupported scopes require clarification instead of an unfiltered financial report', live, () => {
  const questions = [
    'Previsión de tesorería a 15 días', 'Riesgo de impago del cliente Acme',
    'Rentabilidad de ' + (new Date().getFullYear() + 1), 'Gastos por proveedor de este trimestre',
    'Gastos duplicados de marzo', 'Asiento -2', 'Explica el asiento 4 de 2025',
    'Comprueba gastos duplicados y la concentración de clientes', 'Comparativa anual de Acme 2020',
  ]
  const { results } = conversation(questions)
  for (const [i, result] of results.entries()) {
    assert.equal(result.mode, 'clarify', questions[i])
    assert.match(result.text, /\?/)
  }
})

test('a change of period can follow the active financial report without repeating its name', live, () => {
  const follow = (finance, prompt) => ({ prompt, history: [], focus: 'accounting',
    context: { tasks: ['draft', 'finance'], active: 'finance', finance } })
  const { results } = conversation([follow('customers', '¿Y en 2024?'), follow('cash', '¿Y a 90 días?')])
  assert.deepEqual(results, [
    { mode: 'finance', topic: 'customers', year: 2024 }, { mode: 'finance', topic: 'cash', days: 90 },
  ])
})
