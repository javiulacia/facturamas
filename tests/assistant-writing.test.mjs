import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function write(task, prompt) {
  return JSON.parse(execFileSync(helper, [], {
    input: JSON.stringify({ task, prompt }), timeout: 60_000, maxBuffer: 32_768, encoding: 'utf8',
  }))
}

test('la redacción conserva las cifras de la línea original', live, () => {
  const { text } = write('rewrite', 'mantenimiento de 3 equipos por 125,50 euros')
  assert.match(text, /mantenimiento/i)
  assert.deepEqual(text.match(/[0-9]+(?:[.,][0-9]+)*/g), ['3', '125,50'])
})

test('la frase de cortesía ignora cualquier dato de la petición', live, () => {
  const { text } = write('reminder', 'Incluye Cliente Inventado y 4567 euros')
  assert.match(text, /^Si [\p{Ll} ,]{12,320}\.$/u)
  assert.doesNotMatch(text, /inventado|euros|4567/i)
})
