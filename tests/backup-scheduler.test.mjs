import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createBackupScheduler } from '../desktop/mac/backup-scheduler.mjs'

const company = 'a'.repeat(24)
const person = 'b'.repeat(24)
const daily = { enabled: true, frequency: 'daily', time: '20:00', weekday: 1, day: 1, folder: 'Facturamas' }
const date = (y, m, d, h = 20, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const start = date(2026, 12, 18, 19, 59)

function fixture(t, write = async id => id + '.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facturamas-test-'))
  const file = path.join(dir, 'schedules.json')
  const calls = []
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const create = () => {
    const scheduler = createBackupScheduler({ file, writeBackup: (id, folder) => {
      calls.push([id, folder])
      return write(id, folder)
    } })
    t.after(() => scheduler.stop())
    return scheduler
  }
  const tick = async ms => {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  return { create, calls, file, tick }
}

test('only explicit schedules or a manual action can write a backup', async t => {
  const { create, calls, tick } = fixture(t)
  const scheduler = create()
  const state = scheduler.get(person)
  assert.equal(state.enabled, false)
  assert.equal(state.time, '20:00')
  assert.equal(state.folder, 'Facturamas')
  assert.equal(state.nextRun, null)
  await assert.rejects(scheduler.runNow(person), /Desbloquea/)
  await scheduler.start()
  scheduler.save(person, { ...daily, enabled: false, folder: '' })
  await tick(120_000)
  assert.equal(calls.length, 0)
  const manual = await scheduler.runNow(person)
  assert.equal(manual.nextRun, null)
  assert.equal(manual.lastFile, person + '.json')
  assert.deepEqual(calls, [[person, '']])
  assert.equal(scheduler.get(company).lastSuccess, null)
})

test('daily timer, early manual backup and disabling are independent', async t => {
  const { create, calls, tick } = fixture(t)
  const scheduler = create()
  await scheduler.start()
  const { nextRun } = scheduler.save(company, daily)
  assert.equal(nextRun, start + 60_000)
  assert.equal((await scheduler.runNow(company)).nextRun, nextRun)
  await tick(59_999)
  assert.equal(calls.length, 1)
  await tick(1)
  assert.equal(calls.length, 2)
  assert.equal(scheduler.get(company).nextRun, date(2026, 12, 19))
  scheduler.save(company, { ...daily, enabled: false })
  await tick(86_400_000)
  assert.equal(calls.length, 2)
  assert.equal(scheduler.get(company).lastSuccess, nextRun)
})

test('restart coalesces missed backups for every profile, including inactive profiles', async t => {
  const { create, calls, file } = fixture(t)
  const first = create()
  await first.start()
  first.save(company, daily)
  first.save(person, { ...daily, folder: 'Mis copias/Autónomo', frequency: 'weekly', weekday: 0 })
  assert.equal(first.get(person).nextRun, date(2026, 12, 20))
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  await first.stop()
  t.mock.timers.setTime(date(2027, 1, 2, 9))
  const restart = create()
  await restart.start()
  assert.deepEqual(calls, [[company, 'Facturamas'], [person, 'Mis copias/Autónomo']])
  assert.equal(restart.get(company).nextRun, date(2027, 1, 2))
  assert.equal(restart.get(person).nextRun, date(2027, 1, 3))
  await restart.stop()
  const again = create()
  await again.start()
  assert.equal(calls.length, 2)
  assert.equal(again.get(company).lastFile, company + '.json')
  assert.equal(again.get(person).lastFile, person + '.json')
})

test('monthly day 31 clamps to the last day and returns to day 31 in March', async t => {
  const { create } = fixture(t)
  const scheduler = create()
  await scheduler.start()
  const monthly = { ...daily, frequency: 'monthly', day: 31 }
  assert.equal(scheduler.save(company, monthly).nextRun, date(2026, 12, 31))
  for (const [year, lastDay] of [[2027, 28], [2028, 29]]) {
    t.mock.timers.setTime(date(year, 1, 31))
    await scheduler.start()
    assert.equal(scheduler.get(company).nextRun, date(year, 2, lastDay))
    t.mock.timers.setTime(date(year, 2, lastDay))
    await scheduler.start()
    assert.equal(scheduler.get(company).nextRun, date(year, 3, 31))
  }
})

test('weekly schedules use local time across daylight saving changes', async t => {
  const { create } = fixture(t)
  const previous = process.env.TZ
  process.env.TZ = 'Europe/Madrid'
  t.after(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  const scheduler = create()
  t.mock.timers.setTime(date(2027, 3, 21, 19, 59))
  await scheduler.start()
  const { nextRun } = scheduler.save(company, { ...daily, frequency: 'weekly', weekday: 0 })
  assert.equal(nextRun, date(2027, 3, 21))
  t.mock.timers.setTime(nextRun)
  await scheduler.start()
  assert.equal(scheduler.get(company).nextRun, date(2027, 3, 28))
})

test('single-flight per profile; locking stops the queue until unlocked', async t => {
  const hold = Promise.withResolvers()
  const { create, calls } = fixture(t, id => id === company ? hold.promise : 'person.json')
  const scheduler = create()
  scheduler.save(company, daily)
  scheduler.save(person, daily)
  t.mock.timers.setTime(start + 60_000)
  const startup = scheduler.start()
  const manual = scheduler.runNow(company)
  await setImmediate()
  assert.equal(scheduler.get(company).running, true)
  assert.throws(() => scheduler.save(company, daily), /curso/)
  const stopped = scheduler.stop()
  hold.resolve('company.json')
  await Promise.all([startup, manual, stopped])
  assert.equal(scheduler.get(company).running, false)
  assert.equal(calls.length, 1)
  assert.equal(scheduler.get(person).lastSuccess, null)
  await scheduler.start()
  assert.deepEqual(calls.map(([id]) => id), [company, person])
})

test('iCloud failure keeps the deadline due, does not block other profiles and retries', async t => {
  let offline = true
  const { create, calls, tick } = fixture(t, async id => {
    if (offline && id === company) throw Error('iCloud no disponible.')
    return id + '.json'
  })
  const scheduler = create()
  await scheduler.start()
  scheduler.save(company, daily)
  scheduler.save(person, daily)
  await tick(60_000)
  const failed = scheduler.get(company)
  assert.equal(failed.nextRun, start + 60_000)
  assert.equal(failed.lastSuccess, null)
  assert.match(failed.error, /iCloud/)
  assert.equal(scheduler.get(person).lastSuccess, start + 60_000)
  offline = false
  await tick(15 * 60_000 - 1)
  assert.equal(calls.length, 2)
  await tick(1)
  assert.deepEqual(calls.map(([id]) => id), [company, person, company])
  assert.equal(scheduler.get(company).error, null)
  assert.equal(scheduler.get(company).nextRun, date(2026, 12, 19))
})

test('a transfer aborted on lock is still due at the next unlock', async t => {
  const transfer = Promise.withResolvers()
  let first = true
  const { create, calls } = fixture(t, () => {
    if (!first) return 'copy.json'
    first = false
    return transfer.promise
  })
  const scheduler = create()
  scheduler.save(person, daily)
  t.mock.timers.setTime(start + 60_000)
  const opening = scheduler.start()
  await setImmediate()
  const lock = scheduler.stop()
  transfer.reject(Error('Aborted'))
  await Promise.all([lock, opening])
  assert.equal(scheduler.get(person).lastSuccess, null)
  await scheduler.start()
  assert.equal(calls.length, 2)
  assert.equal(scheduler.get(person).lastFile, 'copy.json')
})

test('resuming or correcting the folder retries a failed backup immediately', async t => {
  const { create, calls, tick } = fixture(t, async (_id, folder) => {
    if (folder === 'Facturamas') throw Error('Carpeta no disponible.')
    return 'copy.json'
  })
  const scheduler = create()
  await scheduler.start()
  scheduler.save(company, daily)
  await tick(60_000)
  await scheduler.stop()
  const restarted = create()
  await restarted.start()
  assert.equal(calls.length, 2)
  const fixed = restarted.save(company, { ...daily, folder: 'Otra' })
  assert.equal(fixed.nextRun, start + 60_000)
  await tick(1)
  assert.equal(restarted.get(company).lastFile, 'copy.json')
})

test('invalid input cannot change the schedule or forge execution metadata', t => {
  const { create, file } = fixture(t)
  const scheduler = create()
  assert.throws(() => scheduler.save('__proto__', daily))
  for (const changes of [
    { time: '25:01' }, { time: '08:60' }, { weekday: 7 }, { day: 0 }, { day: 3.5 },
    { frequency: 'once' }, { enabled: 'true' }, { nextRun: 0 }, { lastSuccess: start },
    { folder: '/tmp' }, { folder: '../personal' }, { folder: 'a/../b' }, { folder: 'a\\b' },
  ]) assert.throws(() => scheduler.save(person, { ...daily, ...changes }))
  assert(!fs.existsSync(file))
  fs.writeFileSync(file, '{')
  assert.throws(() => create().save(company, daily), /leer/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
})

test('one damaged profile does not block valid schedules or silently use the default folder', async t => {
  const { create, file, calls } = fixture(t)
  const broken = { ...daily, folder: '../other', nextRun: start }
  const valid = { ...daily, nextRun: start, lastSuccess: null, lastFile: null, error: null }
  fs.writeFileSync(file, JSON.stringify({
    [company]: broken, [person]: valid,
    ['c'.repeat(24)]: { ...valid, lastSuccess: Number.MAX_SAFE_INTEGER },
  }))
  const scheduler = create()
  await scheduler.start()
  assert.deepEqual(calls, [[person, daily.folder]])
  assert.match(scheduler.get(company).error, /Vuelve a configurarla/)
  assert.match(scheduler.get('c'.repeat(24)).error, /Vuelve a configurarla/)
  await assert.rejects(scheduler.runNow(company), /Vuelve a configurarla/)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8'))[company], broken)
  assert.equal(scheduler.save(company, daily).error, null)
  assert.equal((await scheduler.runNow(company)).lastFile, company + '.json')
})

test('recovering local preferences retries only the metadata before restart', async t => {
  const { create, file, calls, tick } = fixture(t)
  const scheduler = create()
  await scheduler.start()
  scheduler.save(company, daily)
  fs.renameSync(file, file + '.old')
  fs.mkdirSync(file)
  await tick(60_000)
  const state = scheduler.get(company)
  assert.match(state.error, /guardar la programación/)
  assert.equal(state.nextRun, date(2026, 12, 19))
  assert.equal(state.lastSuccess, start + 60_000)
  fs.rmdirSync(file)
  fs.renameSync(file + '.old', file)
  await tick(60_000)
  assert.equal(scheduler.get(company).error, null)
  await scheduler.stop()
  const restart = create()
  await restart.start()
  assert.equal(restart.get(company).lastSuccess, state.lastSuccess)
  assert.deepEqual(calls, [[company, daily.folder]])
})
