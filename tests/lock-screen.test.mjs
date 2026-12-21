import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const { JSDOM } = createRequire(new URL('../frontend/package.json', import.meta.url))('jsdom')
const source = ext => readFileSync(new URL('../desktop/mac/lock.' + ext, import.meta.url), 'utf8')

// Use the real lock markup and preload without touching Electron's app data.
async function fixture(t) {
  const { window } = new JSDOM(source('html'))
  const { document } = window
  t.after(() => window.close())
  const sent = []
  const ipcRenderer = new EventEmitter()
  ipcRenderer.send = (name, payload) => {
    assert.equal(name, 'lock:request')
    sent.push(structuredClone(payload))
  }
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 })
  runInNewContext(source('cjs'), {
    window, document, Date, setTimeout, clearTimeout,
    require: name => { assert.equal(name, 'electron'); return { ipcRenderer } },
  })
  await new Promise(resolve => window.addEventListener('DOMContentLoaded', resolve))
  return {
    sent, document, form: document.querySelector('form'), input: document.querySelector('#secret'),
    submit: document.querySelector('button'), recovery: document.querySelector('#recovery'),
    status: document.querySelector('[role=status]'),
    state: (state, details, touchID = true) => ipcRenderer.emit('lock:state', {}, state, touchID, details),
  }
}

test('native unlock works with or without Touch ID and releases the workspace title bar', async t => {
  const { state, submit, recovery, input, document, sent } = await fixture(t)
  state('locked')
  assert.equal(document.activeElement, submit)
  assert.match(submit.textContent, /Touch ID/)
  assert.ok(recovery.hidden && input.disabled)
  submit.click()
  submit.click()
  assert.deepEqual(sent, [{ action: 'macos' }])
  state('cancelled', { method: 'macos' }, false)
  assert.match(submit.textContent, /macOS/)
  assert.ok(document.body.hasAttribute('data-draggable'))
  for (const step of ['opening', 'open']) {
    state(step)
    assert.ok(submit.disabled)
    assert.ok(!document.body.hasAttribute('data-draggable'))
  }
})

test('PIN submission keeps leading zeros, clears the secret and blocks duplicate requests', async t => {
  const { state, document, form, input, recovery, sent, status } = await fixture(t)
  state('locked', { method: 'pin' })
  assert.equal(document.activeElement, input)
  assert.equal(input.inputMode, 'numeric')
  assert.equal(input.type, 'password')
  for (const value of ['12345', '1234567890123', 'abc123']) {
    input.value = value
    form.requestSubmit()
    assert.match(status.textContent, /6 a 12/)
  }
  input.value = '001234'
  form.requestSubmit()
  assert.equal(input.value, '')
  state('authenticating', { method: 'pin' })
  assert.ok(input.disabled && recovery.disabled)
  form.requestSubmit()
  recovery.click()
  assert.deepEqual(sent, [{ action: 'secret', secret: '001234' }])
})

test('password errors are plain text and relocking or choosing macOS clears the field', async t => {
  const { state, submit, input, recovery, status, sent } = await fixture(t)
  const method = 'password'
  state('locked', { method })
  assert.equal(input.inputMode, 'text')
  for (const value of ['123456789', 'a'.repeat(129), ' '.repeat(12), '🔐'.repeat(9), '  clave con espacios  ']) {
    input.value = value
    submit.click()
  }
  assert.deepEqual(sent, [{ action: 'secret', secret: '  clave con espacios  ' }])
  assert.equal(input.value, '')
  const message = 'Contraseña incorrecta <b>prueba</b>'
  state('cancelled', { method, message })
  assert.equal(status.textContent, message)
  input.value = 'incompleta'
  state('locked', { method })
  assert.equal(input.value, '')
  input.value = 'olvidada'
  recovery.click()
  assert.equal(input.value, '')
  assert.deepEqual(sent.at(-1), { action: 'macos' })
  state('cancelled', { method })
  input.value = '🔐'.repeat(128)
  submit.click()
  assert.deepEqual(sent.at(-1), { action: 'secret', secret: '🔐'.repeat(128) })
})

test('retry delay uses seconds, permits macOS recovery and never re-enables a hidden screen', async t => {
  const { state, document, submit, input, recovery, sent } = await fixture(t)
  const details = { method: 'pin', retryAfter: 2, message: 'PIN incorrecto.' }
  state('cancelled', details)
  assert.ok(input.disabled && submit.disabled && !recovery.disabled)
  t.mock.timers.tick(1000)
  assert.match(submit.textContent, /1 s/)
  t.mock.timers.tick(1000)
  assert.equal(document.activeElement, input)
  assert.ok(!submit.disabled)
  state('cancelled', details)
  recovery.click()
  assert.deepEqual(sent, [{ action: 'macos' }])
  state('opening', { method: 'pin' })
  t.mock.timers.tick(3000)
  assert.ok(input.disabled && submit.disabled && recovery.disabled)
})
