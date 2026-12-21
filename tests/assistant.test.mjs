import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createAssistant } from '../desktop/mac/assistant.mjs'

const id = 'a'.repeat(24)
const key = 'b'.repeat(36)
function setup(run) {
  let current
  const origin = 'http://127.0.0.1:5174'
  const assistant = createAssistant({ origin, current: () => current, run })
  function open() {
    let invoke
    const contents = Object.assign(new EventEmitter(), {
      ipc: { handle: (name, handle) => { if (name === 'assistant:local') invoke = handle } },
      mainFrame: {}, isDestroyed: () => false, getURL: () => origin + '/assistant',
    })
    current = contents
    assistant.attach(contents)
    return { invoke, contents, event: { senderFrame: contents.mainFrame } }
  }
  return { ...open(), open, assistant }
}

test('rejects invalid IPC sources, tasks, profile ids and oversized prompts', async () => {
  let calls = 0
  const { invoke, event, contents } = setup(() => calls++)
  for (const args of [[{}, id, key, 'status', ''], [event, 'x', key, 'status', ''],
    [event, id, key, 'exec', 'text'], [event, id, key, 'draft', 'a'.repeat(4001)]]) {
    assert.ok((await invoke(...args)).error)
  }
  contents.getURL = () => 'https://other.invalid/'
  assert.ok((await invoke(event, id, key, 'status', '')).error)
  assert.equal(calls, 0)
})

test('lock and cancellation interrupt generation and discard late results', async () => {
  let signal
  const { assistant, invoke, event } = setup((_, data, controller) => {
    assert.deepEqual(data, { task: 'draft', prompt: 'texto' })
    signal = controller
    return { cliente: 'privado' }
  })
  const pending = invoke(event, id, key, 'draft', 'texto')
  assistant.stop()
  assert.equal(signal.aborted, true)
  assert.deepEqual(await pending, { error: 'Solicitud cancelada.' })
  const second = invoke(event, id, key, 'draft', 'texto')
  invoke(event, id, key, 'cancel', '')
  assert.ok((await second).error)
  assert.equal(signal.aborted, true)
})

test('a document reload cancels one-shot tasks and releases their keys before a late result', async () => {
  const jobs = []
  const { invoke, contents, event } = setup((_, data, signal) => {
    const deferred = Promise.withResolvers()
    jobs.push({ signal, resolve: deferred.resolve })
    return deferred.promise
  })
  const draft = () => invoke(event, id, key, 'draft', 'texto')
  const pending = draft()
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  assert.equal(jobs[0].signal.aborted, false)
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  assert.equal(jobs[0].signal.aborted, true)
  const fresh = draft()
  assert.equal(jobs.length, 2)
  jobs[0].resolve({ cliente: 'anterior' })
  assert.deepEqual(await pending, { error: 'Solicitud cancelada.' })
  await invoke(event, id, key, 'cancel', '')
  assert.equal(jobs[1].signal.aborted, true)
  jobs[1].resolve({ cliente: 'nuevo' })
  assert.deepEqual(await fresh, { error: 'Solicitud cancelada.' })
})

test('renderer loss and cancellation affect only the owning workspace', async () => {
  for (const reason of ['destroyed', 'render-process-gone']) {
    const signals = []
    const old = setup((_, data, signal) => {
      signals.push(signal)
      return { text: data.prompt }
    })
    const pending = old.invoke(old.event, id, key, 'rewrite', 'anterior')
    const next = old.open()
    next.invoke(next.event, id, key, 'cancel', '')
    assert.equal(signals[0].aborted, false)
    const fresh = next.invoke(next.event, id, key, 'rewrite', 'nuevo')
    old.contents.emit(reason)
    assert.equal(signals[0].aborted, true)
    assert.equal(signals[1].aborted, false)
    assert.deepEqual(await pending, { error: 'Solicitud cancelada.' })
    assert.deepEqual(await fresh, { text: 'nuevo' })
  }
})

test('concept expansion only passes a short string, accepts at most five terms and rejects other output', async () => {
  const calls = []
  let terms = ['asistencia técnica']
  const { event, invoke } = setup((_, data) => {
    calls.push(data)
    return { terms, document: 'private' }
  })
  const expand = prompt => invoke(event, id, key, 'concepts', prompt)
  for (const prompt of [' ', 'x'.repeat(181), { document: 'private' }]) assert.ok((await expand(prompt)).error)
  assert.equal(calls.length, 0)
  assert.deepEqual(await expand('soporte técnico'), { terms })
  assert.deepEqual(calls, [{ task: 'concepts', prompt: 'soporte técnico' }])
  for (terms of [['servicio 2026'], ['Nombre Inventado'], ['palabra '.repeat(5)], Array(6).fill('apoyo')]) {
    assert.ok((await expand('soporte técnico')).error)
  }
})
