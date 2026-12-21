import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function conversation(prompts) {
  const input = prompts.map((prompt, index) => JSON.stringify({ id: String(index), prompt }) + '\n').join('')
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
