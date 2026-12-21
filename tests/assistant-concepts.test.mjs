import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function expand(prompt) {
  return JSON.parse(execFileSync(helper, [], {
    input: JSON.stringify({ task: 'concepts', prompt }), encoding: 'utf8', timeout: 60_000,
  }))
}

test('rejects invalid concept input before asking the local model', { skip: !helper }, () => {
  for (const prompt of [' ', 'u'.repeat(181), ['un fichero']]) {
    assert.deepEqual(Object.keys(expand(prompt)), ['error'])
  }
})

test('expands a billing concept into bounded terms without rewriting the input', live, () => {
  const { terms } = expand('soporte técnico')
  assert.ok(terms.length > 0 && terms.length <= 5)
  assert.equal(terms.length, new Set(terms).size)
  assert.ok(!terms.includes('soporte técnico'))
  for (const term of terms) {
    assert.match(term, /^[a-záéíóúüñ]+(?: [a-záéíóúüñ]+){0,3}$/u)
    assert.ok(term.length <= 60)
  }
})

test('avoids expanding customer names, email, identifiers or questions', live, () => {
  for (const prompt of ['Ana López', 'contacto@example.invalid', 'NIF A12345678', '¿Tengo facturas impagadas?']) {
    assert.deepEqual(expand(prompt), { terms: [] })
  }
})
