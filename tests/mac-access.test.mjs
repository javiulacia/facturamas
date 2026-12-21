import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAccess } from '../desktop/mac/access.mjs'

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 })
  const calls = []
  const access = createAccess({
    minutes: 5,
    authenticate: async () => calls.push('auth'),
    open: async () => calls.push('start'),
    close: () => calls.push('stop'),
    changed: state => calls.push(state),
    ...options,
  })
  return { access, calls, tick: ms => t.mock.timers.tick(ms) }
}

test('opening storage requires successful macOS authentication, including after cancellation', async t => {
  let cancel = true
  const { access, calls } = fixture(t, {
    authenticate: async () => { if (cancel) throw Error('cancel') },
  })
  assert.equal(access.state, 'locked')
  assert.equal(access.activity(), false)
  await access.unlock()
  assert.deepEqual(calls, ['authenticating', 'cancelled'])
  cancel = false
  await access.unlock()
  assert.deepEqual(calls.slice(-4), ['authenticating', 'opening', 'start', 'open'])
})

test('one prompt at a time and no stale grant on sleep or screen lock', async t => {
  const prompt = Promise.withResolvers()
  const { access, calls } = fixture(t, { authenticate: () => prompt.promise })
  const first = access.unlock()
  await access.unlock()
  access.lock()
  prompt.resolve()
  await first
  assert.deepEqual(calls, ['authenticating', 'locked'])
  assert.equal(access.state, 'locked')
})

test('lock during service startup never exposes the workspace', async t => {
  const opening = Promise.withResolvers()
  const { access, calls } = fixture(t, { open: () => opening.promise })
  const unlocking = access.unlock()
  await Promise.resolve()
  assert.equal(access.state, 'opening')
  access.lock()
  opening.resolve()
  await unlocking
  assert.equal(access.state, 'locked')
  assert.equal(calls.at(-1), 'stop')
  assert(!calls.includes('open'))
})

test('inactivity counts from last input, then stops storage and requires a fresh prompt', async t => {
  const { access, calls, tick } = fixture(t)
  await access.unlock()
  tick(299_000)
  assert(access.activity())
  tick(299_999)
  assert.equal(access.state, 'open')
  tick(1)
  assert.deepEqual(calls.slice(-2), ['locked', 'stop'])
  assert.equal(access.activity(), false)
  await access.unlock()
  assert.equal(calls.filter(s => s === 'auth').length, 2)
  access.setMinutes(1)
  tick(60_000)
  assert.equal(access.state, 'locked')
})

test('the first event after a suspended timer cannot prolong an expired session', async t => {
  const { access } = fixture(t)
  await access.unlock()
  t.mock.timers.setTime(Date.now() + 301_000)
  assert.equal(access.activity(), false)
  assert.equal(access.state, 'locked')
})

test('moving wall time backwards cannot extend an unlocked session', async t => {
  const { access, calls } = fixture(t)
  let monotonic = 100
  t.mock.method(performance, 'now', () => monotonic)
  await access.unlock()
  t.mock.timers.setTime(1)
  monotonic += 300_000
  assert.equal(access.activity(), false)
  assert.deepEqual(calls.slice(-2), ['locked', 'stop'])
})

test('a failed workspace attachment closes services and allows a fresh unlock', async t => {
  t.mock.method(console, 'error', () => {})
  let fail = true
  const { access, calls } = fixture(t, {
    changed(state) { if (state === 'open' && fail) throw Error('unavailable') },
  })
  await access.unlock()
  assert.equal(access.state, 'error')
  assert.equal(access.activity(), false)
  assert.deepEqual(calls, ['auth', 'start', 'stop'])
  fail = false
  await access.unlock()
  assert.equal(access.state, 'open')
  assert.deepEqual(calls.slice(-2), ['auth', 'start'])
})

test('local storage is stopped even when the lock UI is unavailable', async t => {
  const { access, calls } = fixture(t, {
    changed(state) { if (state === 'locked') throw Error('renderer unavailable') },
  })
  await access.unlock()
  assert.throws(access.lock, /renderer unavailable/)
  assert.equal(access.state, 'locked')
  assert.equal(calls.at(-1), 'stop')
})

test('turning inactivity off cancels an armed timer without disabling the manual lock', async t => {
  const { access, tick, calls } = fixture(t)
  await access.unlock()
  access.configure({ autoLock: false, minutes: 1 })
  tick(3_600_000)
  assert(access.activity())
  access.lock()
  assert.equal(calls.at(-1), 'stop')
  await access.unlock()
  tick(3_600_000)
  assert(access.active())
  access.configure({ autoLock: true, minutes: 10 })
  tick(599_999)
  assert(access.active())
  tick(1)
  assert.equal(access.state, 'locked')
})
