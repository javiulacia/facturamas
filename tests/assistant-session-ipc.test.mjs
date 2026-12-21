import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createAssistant } from '../desktop/mac/assistant.mjs'

const origin = 'http://127.0.0.1:5174'
const profile = 'a'.repeat(24)
const other = 'b'.repeat(24)
const session = randomUUID()
const key = randomUUID()
const history = [{ user: 'Pregunta', assistant: 'Respuesta' }]
const chat = { mode: 'chat', text: '¿Qué necesitas?' }
const line = message => JSON.stringify(message) + '\n'

function setup(t) {
  const children = []
  function spawnSession() {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(),
      kill() { this.killed = true },
      next() { return JSON.parse(this.stdin.read().toString()) },
      reply(result = chat, id = key) { this.stdout.write(line({ id, result })) },
    })
    children.push(child)
    return child
  }
  const ipc = new EventEmitter()
  const handlers = new Map()
  const partials = []
  ipc.handle = (name, fn) => handlers.set(name, fn)
  const contents = Object.assign(new EventEmitter(), {
    ipc, mainFrame: {}, isDestroyed: () => false, getURL: () => origin + '/assistant',
    send: (...args) => partials.push(args),
  })
  let current = contents
  const service = createAssistant({ origin, current: () => current, spawnSession })
  service.attach(contents)
  t.after(() => service.stop())
  const event = { senderFrame: contents.mainFrame }
  const turn = ({ sender = event, id = profile, tab = session, job = key, prompt = 'Hola', prior = history, context } = {}) =>
    handlers.get('assistant:turn')(sender, id, tab, job, prompt, prior, undefined, context)
  const cancel = (id = profile) => ipc.emit('assistant:close', event, id, session)
  return { children, contents, partials, turn, cancel, service, lock: () => { current = null } }
}

test('one session per conversation, updated history and UTF-8 snapshot framing', async t => {
  const { turn, children, partials } = setup(t)
  const pending = turn({ prior: [{ ...history[0], records: 'omit' }] })
  const child = children[0]
  assert.deepEqual(child.next(), { id: key, prompt: 'Hola', history })
  const data = Buffer.from(line({ id: key, partial: '¿Qué' }) + line({ id: key, partial: chat.text }) +
    line({ id: key, result: chat }))
  const split = data.indexOf('é') + 1
  child.stdout.write(data.subarray(0, split))
  child.stdout.write(data.subarray(split))
  assert.deepEqual(await pending, chat)
  assert.deepEqual(partials, ['¿Qué', chat.text].map(text => ['assistant:partial', profile, session, key, text]))
  const job = randomUUID()
  const next = turn({ job, prompt: '¿Y el IVA?' })
  assert.deepEqual(child.next(), { id: job, prompt: '¿Y el IVA?', history })
  child.reply({ mode: 'accounting' }, job)
  assert.deepEqual(await next, { mode: 'accounting' })
  assert.equal(children.length, 1)
})

test('invalid sender, profile, history or message cannot start a process', async t => {
  const { turn, children, contents } = setup(t)
  for (const bad of [{ sender: {} }, { sender: { senderFrame: {} } }, { id: 'unknown' },
    { tab: 1 }, { job: 'x'.repeat(36) }, { prompt: ' ' }, { prompt: 'x'.repeat(4001) },
    { prior: [null] }, { prior: Array(5).fill(history[0]) }, { prior: [{ user: 'a', assistant: 'b'.repeat(1601) }] },
    { prior: [{ user: 'a'.repeat(4000), assistant: 'b' }] }]) assert.ok((await turn(bad)).error)
  contents.getURL = () => 'https://other.invalid/'
  assert.ok((await turn()).error)
  assert.equal(children.length, 0)
})

test('a different profile cannot reuse or cancel a tab, and stop interrupts all active turns', async t => {
  const { turn, children, cancel, service } = setup(t)
  const first = turn()
  cancel(other)
  assert.ok((await turn({ job: randomUUID() })).error)
  assert.ok((await turn({ id: other })).error)
  const second = turn({ id: other, tab: randomUUID() })
  const third = turn({ tab: randomUUID() })
  assert.ok((await turn({ tab: randomUUID() })).error)
  assert.equal(children.length, 3)
  assert.ok(children.every(child => !child.killed))
  service.stop()
  for (const pending of [first, second, third]) assert.ok((await pending).error)
  assert.ok(children.every(child => child.killed))
})

test('cancellation, workspace loss, lock and navigation discard late events and invalidate the transcript', async t => {
  for (const action of [
    ({ cancel }) => cancel(),
    ({ contents }) => contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }),
    ({ contents }) => contents.emit('destroyed'),
    ({ lock }) => lock(),
  ]) {
    const app = setup(t)
    const pending = app.turn()
    const child = app.children[0]
    action(app)
    child.stdout.write(line({ id: key, partial: 'late' }) + line({ id: key, result: chat }))
    assert.ok((await pending).error)
    assert.ok(child.killed)
    assert.deepEqual(app.partials, [])
  }
})

test('invalid frames, oversized output and child errors fail closed without exposing diagnostics', async t => {
  const { turn, children } = setup(t)
  for (const action of [
    child => child.stdout.write('not-JSON\n'),
    child => child.reply({ mode: 'delete' }),
    child => child.reply({ mode: 'chat', text: 'z'.repeat(1601) }),
    child => child.reply(chat, randomUUID()),
    child => child.stdout.write('x'.repeat(32769)),
    child => child.emit('error', Error('private data')),
    child => child.emit('close', 1),
  ]) {
    const pending = turn()
    const child = children.at(-1)
    assert.deepEqual(child.next().history, history)
    action(child)
    const { error } = await pending
    assert.ok(error && !error.includes('private data'))
    assert.ok(child.killed)
  }
})

test('hanging local model times out and releases the session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { turn, children } = setup(t)
  const pending = turn()
  t.mock.timers.tick(60_000)
  assert.ok((await pending).error)
  assert.ok(children[0].killed)
})

test('idle transcripts have a bound, with new history on reactivation', async t => {
  const { turn, children } = setup(t)
  for (const tab of [session, randomUUID(), randomUUID(), randomUUID(), randomUUID(), session]) {
    const pending = turn({ tab })
    const child = children.at(-1)
    assert.deepEqual(child.next().history, history)
    child.reply()
    assert.deepEqual(await pending, chat)
  }
  assert.equal(children.length, 6)
  assert.deepEqual(children.filter(c => c.killed), children.slice(0, 2))
})

test('preload forwards only matching text, cleaning listeners on success and IPC failure', async () => {
  let bridge
  const ipcRenderer = new EventEmitter()
  const contextBridge = { exposeInMainWorld: (_, api) => { bridge = api } }
  runInNewContext(readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8'), {
    process: { platform: 'darwin' }, require: () => ({ contextBridge, ipcRenderer }),
  })
  const got = []
  const ask = () => bridge.assistantTurn(profile, session, key, 'Hola', history, (...args) => got.push(args))
  ipcRenderer.invoke = async (...args) => {
    assert.deepEqual(args, ['assistant:turn', profile, session, key, 'Hola', history, undefined, undefined])
    for (const [p, s, k] of [[other, session, key], [profile, randomUUID(), key], [profile, session, randomUUID()],
      [profile, session, key]]) ipcRenderer.emit('assistant:partial', { sender: 'private' }, p, s, k, 'Hola')
    return chat
  }
  assert.deepEqual(await ask(), chat)
  assert.deepEqual(got, [['Hola']])
  assert.equal(ipcRenderer.listenerCount('assistant:partial'), 0)
  ipcRenderer.invoke = async () => { throw Error('Disconnected') }
  await assert.rejects(ask())
  assert.equal(ipcRenderer.listenerCount('assistant:partial'), 0)
  ipcRenderer.send = (...args) => assert.deepEqual(args, ['assistant:close', profile, session])
  bridge.assistantClose(profile, session)
})

test('projects only task flags and validates customer suggestions for an existing tab', async t => {
  const { turn, children } = setup(t)
  for (const context of [{ search: 'bad' }, { missing: ['profile'] }, { draft: 'unknown' }]) {
    assert.ok((await turn({ context })).error)
  }
  assert.equal(children.length, 0)
  const flags = { draft: 'budgets', missing: ['concepto'], customer: 'unverified', search: 'none' }
  const pending = turn({ context: { ...flags, client: { name: 'private' } } })
  const worker = children[0]
  assert.deepEqual(worker.next().context, flags)
  const result = { mode: 'customer', term: 'Grupo Faro', assign: true }
  worker.reply({ ...result, secret: 'private' })
  assert.deepEqual(await pending, result)
  const prior = [{ user: 'Busca una ficha', assistant: 'Hay más de una coincidencia.' }]
  const next = turn({ prior })
  assert.deepEqual(worker.next().history, prior)
  worker.reply({ mode: 'customer', term: 'Faro', assign: 'true' })
  assert.ok((await next).error)
})

test('resuming a task only accepts references from this turn and ignores local records', async t => {
  const { turn, children } = setup(t)
  for (const context of [{ tasks: ['draft', 'draft'] }, { tasks: ['other'] },
    { tasks: ['draft'], active: 'sales' }, { pending: 'private' }]) {
    assert.ok((await turn({ context })).error)
  }
  assert.equal(children.length, 0)
  const context = { tasks: ['sales', 'quarter'], active: 'quarter', pending: 'task' }
  const first = turn({ context: { ...context, report: { total: 14 }, client: 'private' } })
  const worker = children[0]
  assert.deepEqual(worker.next().context, context)
  worker.reply({ mode: 'resume', target: 'sales', record: 'private' })
  assert.deepEqual(await first, { mode: 'resume', target: 'sales' })
  const next = turn({ context: { tasks: ['quarter'] } })
  worker.reply({ mode: 'resume', target: 'sales' })
  assert.ok((await next).error)
})

test('finance accepts only supported report parameters and never drops a rejected filter', async t => {
  const { turn, children } = setup(t)
  for (const fields of [
    { topic: 'profit', year: 1901 }, { topic: 'cash', days: 7 }, { topic: 'cash', days: 90 },
    { topic: 'suppliers' }, { topic: 'customers' }, { topic: 'checks' }, { topic: 'annual' },
    { topic: 'risk' }, { topic: 'entry' }, { topic: 'entry', sequence: 31 },
  ]) {
    const pending = turn()
    const result = { mode: 'finance', ...fields }
    children.at(-1).reply(result)
    assert.deepEqual(await pending, result)
  }
  for (const fields of [
    { topic: 'unknown' }, { topic: 'profit', year: 1900 }, { topic: 'checks', year: new Date().getFullYear() + 1 },
    { topic: 'cash', days: 15 }, { topic: 'cash', year: 2020 }, { topic: 'risk', year: 2020 },
    { topic: 'customers', days: 30 }, { topic: 'entry', sequence: -1 }, { topic: 'entry', sequence: 2.5 },
    { topic: 'entry', sequence: 1e17 }, { topic: 'annual', year: '2021' }, { topic: 'risk', client: 'private' },
  ]) {
    const pending = turn()
    children.at(-1).reply({ mode: 'finance', ...fields })
    assert.ok((await pending).error)
  }
})
