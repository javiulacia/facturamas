import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createSecurity, intervals, securityMessage } from '../desktop/mac/security.mjs'

const active = () => true
const systemLogin = { action: 'macos' }
const secretLogin = secret => ({ action: 'secret', secret })

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'facturamas-policy-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'security.bin')
  // An identity codec makes the exact payload sent to the OS inspectable.
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from(text),
    decryptString: bytes => bytes.toString(),
  }
  const system = { canPromptTouchID: () => false, promptTouchID: async () => {} }
  const launch = () => createSecurity({ directory, system, storage })
  return { directory, launch, file, system, storage }
}

test('first launch uses macOS, preserves supported legacy timeouts and never writes unasked', t => {
  const { directory, launch, file, system } = fixture(t)
  const service = launch()
  assert.deepEqual(service.view(), {
    onStartup: true, autoLock: true, minutes: 5, method: 'macos', touchID: false, onSystemLock: true, revision: 0,
  })
  system.canPromptTouchID = () => true
  assert.equal(service.view().touchID, true)
  assert.equal(service.consumeStartup(), false)
  for (const delay of [...intervals, 0, -1, 120]) {
    fs.writeFileSync(path.join(directory, 'lock-minutes'), String(delay))
    assert.equal(launch().view().minutes, intervals.includes(delay) ? delay : 5)
  }
  assert(!fs.existsSync(file))
})

test('invalid or stale preferences cannot trigger authentication or replace an accepted policy', async t => {
  const { launch, system } = fixture(t)
  const service = launch()
  const initial = service.view()
  let prompts = 0
  system.promptTouchID = async () => { prompts++ }
  for (const edit of [
    { onStartup: 0 }, { autoLock: 'true' }, { minutes: 0 }, { onSystemLock: 1 }, { method: 'none' },
    { revision: 1 }, { method: 'pin' }, { method: 'pin', secret: ' 012345' }, { method: 'pin', secret: 123456 },
    { method: 'pin', secret: '1234567890123' }, { method: 'password', secret: '          ' },
    { method: 'password', secret: '🔑'.repeat(9) }, { method: 'password', secret: 'ó'.repeat(129) },
  ]) await assert.rejects(service.save({ ...initial, ...edit }, active))
  assert.equal(prompts, 0)
  assert.deepEqual(service.view(), initial)
  await assert.rejects(service.authenticate(secretLogin('123456'), active))
  await assert.rejects(service.authenticate({ action: 'startup' }, active))
  assert.equal(securityMessage(Error('hidden value')).includes('hidden'), false)
})

test('macOS must approve every change in the same live session, even when disabling timeouts', async t => {
  const { system, launch, file, storage } = fixture(t)
  const service = launch()
  const change = { ...service.view(), autoLock: false }
  system.promptTouchID = async () => { throw Error('private reason') }
  await assert.rejects(service.save(change, active), /macOS no ha autorizado/)
  await assert.rejects(service.authenticate(systemLogin, active))
  const prompt = Promise.withResolvers()
  system.promptTouchID = () => prompt.promise
  let live = true
  const pending = service.save(change, () => live)
  await assert.rejects(service.save(change, active))
  live = false
  prompt.resolve()
  await assert.rejects(pending, /sesión/)
  storage.isEncryptionAvailable = () => false
  await assert.rejects(service.save(change, active), /Llavero/)
  assert.equal(service.view().autoLock, true)
  assert(!fs.existsSync(file))
})

test('startup grant follows only an unlocked clean exit and cannot be reused after a crash or lock', async t => {
  const { launch, file, storage } = fixture(t)
  const service = launch()
  await service.save({ ...service.view(), onStartup: false }, active)
  assert.equal(launch().consumeStartup(), false)
  service.finishUnlocked()
  const next = launch()
  assert.equal(next.consumeStartup(), true)
  assert.equal(next.consumeStartup(), false)
  assert.equal(launch().consumeStartup(), false)
  next.finishUnlocked()
  const full = launch()
  storage.isEncryptionAvailable = () => false
  assert.equal(full.consumeStartup(), false)
  await assert.rejects(full.authenticate(systemLogin, active), /Llavero/)
  assert.equal(launch().consumeStartup(), false)
  storage.isEncryptionAvailable = () => true
  fs.writeFileSync(file, '{"policy":{"onStartup":false}}')
  const corrupt = launch()
  assert.equal(corrupt.view().onStartup, true)
  assert.equal(corrupt.consumeStartup(), false)
  assert.match(corrupt.warning, /macOS/)
})

test('PIN verifier stays private, survives timer updates, rotates and is removed when switching to macOS', async t => {
  const { launch, file } = fixture(t)
  const service = launch()
  const pin = '012345678901'
  const saved = await service.save({ ...service.view(), method: 'pin', secret: pin }, active)
  assert.deepEqual(Object.keys(saved).sort(), ['autoLock','method','minutes','onStartup','onSystemLock','revision','touchID'])
  const read = () => JSON.parse(fs.readFileSync(file))
  const first = read().verifier
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert(!fs.readFileSync(file, 'utf8').includes(pin))
  await service.save({ ...saved, minutes: 60 }, active)
  assert.deepEqual(read().verifier, first)
  await assert.rejects(service.save(saved, active))
  const reopened = launch()
  await reopened.authenticate(secretLogin(pin), active)
  await reopened.save({ ...reopened.view(), secret: '234567' }, active)
  assert.notEqual(read().verifier.salt, first.salt)
  await assert.rejects(reopened.authenticate(secretLogin(pin), active))
  await reopened.authenticate(secretLogin('234567'), active)
  await reopened.save({ ...reopened.view(), method: 'macos' }, active)
  assert.equal(read().verifier, null)
  await assert.rejects(reopened.authenticate(secretLogin('234567'), active))
})

test('failure delay survives restart and macOS recovery retains the exact password', async t => {
  const { launch } = fixture(t)
  t.mock.timers.enable({ apis: ['Date'], now: 10000 })
  const password = '  café y té 🔑  '
  const service = launch()
  await service.save({ ...service.view(), method: 'password', secret: password }, active)
  for (let i = 0; i < 3; i++) await assert.rejects(service.authenticate(secretLogin(password.trim()), active))
  const reopened = launch()
  assert.equal(reopened.retryAfter(), 5)
  await assert.rejects(reopened.authenticate(secretLogin(password), active), /Espera/)
  t.mock.timers.tick(5000)
  await assert.rejects(reopened.authenticate(secretLogin(password.trim()), active))
  assert.equal(reopened.retryAfter(), 10)
  await reopened.authenticate(systemLogin, active)
  assert.equal(launch().retryAfter(), 0)
  await launch().authenticate(secretLogin(password), active)
})
