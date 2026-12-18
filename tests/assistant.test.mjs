import test from 'node:test'
import assert from 'node:assert/strict'
import { createAssistant } from '../desktop/mac/assistant.mjs'

const id = 'a'.repeat(24)
const key = 'b'.repeat(36)
function setup(run) {
  let invoke
  const origin = 'http://127.0.0.1:5174'
  const contents = { ipc: { handle: (_, handle) => { invoke = handle } }, mainFrame: {},
    isDestroyed: () => false, getURL: () => origin + '/assistant' }
  const assistant = createAssistant({ origin, current: () => contents, run })
  assistant.attach(contents)
  const event = { senderFrame: contents.mainFrame }
  return { invoke, event, contents, assistant }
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
