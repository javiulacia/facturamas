import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createAssistantLinks } from '../desktop/mac/assistant-links.mjs'

const origin = 'http://127.0.0.1:5174'
function setup() {
  const app = new EventEmitter()
  const sent = []
  let active = false
  let activations = 0
  app.isReady = () => active
  const contents = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(), mainFrame: {}, isDestroyed: () => false,
    getURL: () => origin + '/dashboard', send: (...args) => sent.push(args),
  })
  const links = createAssistantLinks({
    app, origin, current: () => active ? contents : null, activate: () => { activations++ },
  })
  links.attach(contents)
  return {
    sent, contents, activations: () => activations,
    url: url => app.emit('open-url', { preventDefault() {} }, url),
    unlock: () => { active = true; links.flush() },
    mount: (senderFrame = contents.mainFrame) => contents.ipc.emit('assistant:workspace', { senderFrame }, true),
  }
}

test('Atajos espera al desbloqueo y al perfil, y consume una sola vez el destino más reciente', () => {
  const t = setup()
  t.url('facturamas://assistant/invoice')
  t.url('facturamas://assistant/budget')
  t.mount()
  assert.deepEqual(t.sent, [])
  t.unlock()
  t.unlock()
  assert.equal(t.activations(), 0)
  assert.deepEqual(t.sent, [['facturamas:command', 'assistant-budget']])
  t.url('facturamas://assistant')
  t.url('facturamas://assistant/invoice')
  assert.equal(t.activations(), 2)
  assert.deepEqual(t.sent.slice(1), [['facturamas:command', 'assistant'], ['facturamas:command', 'assistant-invoice']])
})

test('Atajos rechaza parámetros, acciones ajenas y marcos distintos del espacio de trabajo', () => {
  const t = setup()
  t.unlock()
  for (const suffix of ['?client=test', '#fragment', '/query?delete=1', '/issue', '/..', '/%69nvoice', '@evil.test']) {
    t.url('facturamas://assistant' + suffix)
  }
  assert.equal(t.activations(), 0)
  t.url('facturamas://assistant/query')
  t.mount({})
  t.contents.getURL = () => origin + '0/other'
  t.mount()
  assert.deepEqual(t.sent, [])
  t.contents.getURL = () => origin + '/'
  t.mount()
  assert.deepEqual(t.sent, [['facturamas:command', 'assistant-query']])
})

test('al recargar la vista espera al nuevo perfil antes de entregar el enlace', () => {
  const t = setup()
  t.unlock()
  t.mount()
  t.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  t.url('facturamas://assistant/query')
  assert.deepEqual(t.sent, [])
  t.mount()
  assert.deepEqual(t.sent, [['facturamas:command', 'assistant-query']])
})
