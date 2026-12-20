import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cloudDrive, scopedCloudDrive } from '../desktop/mac/icloud.mjs'
import { createMacBackups } from '../desktop/mac/backups.mjs'

const id = 'a'.repeat(24)
async function setup(t, exists = true) {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'fm-cloud-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = path.join(parent, 'CloudDocs')
  if (exists) await mkdir(root)
  const options = { api: 'http://127.0.0.1:3001', instance: 'test', token: 'test-token', profileId: id, folder: 'Facturamas', signal: new AbortController().signal }
  return { drive: cloudDrive(root, async () => true), root, parent, options }
}

test('Missing or disconnected Drive stays unavailable and is never created', async t => {
  const { root, drive, options } = await setup(t, false)
  assert.equal(await drive.check(), false)
  await assert.rejects(drive.writeBackup(options), /no está disponible/)
  await assert.rejects(readdir(root), { code: 'ENOENT' })
  await mkdir(root)
  assert.equal(await cloudDrive(root, async () => false).check(), false)
})

test('Selection and later writes cannot escape the root, even after folder substitution', async t => {
  const { root, drive, parent, options } = await setup(t)
  assert.equal(await drive.relativeFolder(root), '')
  await mkdir(path.join(root, 'Seguras'))
  assert.equal(await drive.relativeFolder(path.join(root, 'Seguras')), 'Seguras')
  await assert.rejects(drive.relativeFolder(parent))
  await symlink(parent, path.join(root, 'Facturamas'))
  await assert.rejects(drive.relativeFolder(path.join(root, 'Facturamas')))
  await assert.rejects(drive.writeBackup(options), /enlaces simbólicos/)
  await assert.rejects(drive.writeBackup({ ...options, folder: '../otros' }))
  assert.deepEqual(await readdir(parent), ['CloudDocs'])
})

function responseHeaders() {
  return {
    'content-type': 'application/json', 'x-facturamas-profile-id': id, 'x-facturamas-backup-version': '5',
    'x-facturamas-profile-name': encodeURIComponent('../Río Norte /SL'), 'x-facturamas-instance': 'test',
  }
}

test('Only complete exports of the requested profile from this instance are published', async t => {
  const { root, drive, options } = await setup(t)
  const body = JSON.stringify({ version: 5, scope: 'profile', profileId: id, accountingEvents: [{ profileId: id, sequence: 1 }] })
  const headers = responseHeaders()
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url.pathname + url.search, '/api/settings/backup?scope=profile')
    assert.equal(opts.headers['X-Profile-Id'], id)
    assert.equal(opts.headers['X-Facturamas-Token'], options.token)
    assert.equal(opts.redirect, 'error')
    return new Response(body, { headers })
  })
  await assert.rejects(drive.writeBackup({ ...options, token: '' }), /Desbloquea/)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
  const dest = path.join(root, options.folder, 'Perfil-' + id)
  await assert.rejects(drive.writeBackup({ ...options, instance: 'another' }))
  headers['x-facturamas-profile-id'] = 'b'.repeat(24)
  await assert.rejects(drive.writeBackup(options))
  assert.deepEqual(await readdir(dest), [])
  headers['x-facturamas-profile-id'] = id
  headers['x-facturamas-backup-version'] = '4'
  await assert.rejects(drive.writeBackup(options))
  assert.deepEqual(await readdir(dest), [])
  headers['x-facturamas-backup-version'] = '5'
  const file = await drive.writeBackup(options)
  assert.match(file, /^Facturamas-Río-Norte-SL-.*\.json$/)
  assert.equal(await readFile(path.join(dest, file), 'utf8'), body)
  assert.deepEqual(await readdir(dest), [file])
  globalThis.fetch.mock.mockImplementation(async () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error('interrupted')) },
  }), { headers }))
  await assert.rejects(drive.writeBackup(options))
  assert.deepEqual(await readdir(dest), [file])
  globalThis.fetch.mock.mockImplementation(async () => new Response('', { headers }))
  await assert.rejects(drive.writeBackup(options))
  assert.deepEqual(await readdir(dest), [file])
})

test('A destination replaced while the API prepares the export receives no data', async t => {
  const { root, drive, parent, options } = await setup(t)
  const dest = path.join(root, options.folder, 'Perfil-' + id)
  const outside = path.join(parent, 'Other')
  await mkdir(outside)
  t.mock.method(globalThis, 'fetch', async () => {
    await rename(dest, dest + '-old')
    await symlink(outside, dest)
    return new Response('{"ok":true}', { headers: responseHeaders() })
  })
  await assert.rejects(drive.writeBackup(options))
  assert.deepEqual(await readdir(outside), [])
  assert.deepEqual(await readdir(dest + '-old'), [])
})

test('Exports with the same timestamp do not replace one another', async t => {
  const { root, drive, options } = await setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}', { headers: responseHeaders() }))
  const first = await drive.writeBackup(options)
  const second = await drive.writeBackup(options)
  const dest = path.join(root, options.folder, 'Perfil-' + id)
  assert.notEqual(first, second)
  assert.deepEqual((await readdir(dest)).sort(), [first, second].sort())
})

async function sandbox(t) {
  const { parent, options } = await setup(t, false)
  const normalHome = await realpath(parent)
  const home = path.join(normalHome, 'Library/Containers/com.deepcom.facturamas/Data')
  const root = path.join(normalHome, 'Library/Mobile Documents/com~apple~CloudDocs')
  const selected = path.join(root, 'Facturamas')
  await mkdir(selected, { recursive: true })
  const userData = path.join(home, 'Library/Application Support/Facturamas')
  await mkdir(userData, { recursive: true })
  const access = []
  const app = {
    getPath: name => ({ home, userData })[name],
    startAccessingSecurityScopedResource(bookmark) {
      if (bookmark !== 'private-grant') throw Error('revoked')
      access.push('open')
      return () => access.push('release')
    },
  }
  return { app, access, home, root, selected, options, userData }
}

test('MAS keeps each grant in the main process, persists it on save and reopens it after restarting', async t => {
  const { app, access, selected, options, userData } = await sandbox(t)
  const other = 'b'.repeat(24)
  const config = { enabled: true, frequency: 'daily', time: '20:00', weekday: 1, day: 1, folder: 'Facturamas' }
  const dialog = {
    async showOpenDialog(_win, opts) {
      assert.equal(opts.securityScopedBookmarks, true)
      assert.ok(!opts.defaultPath)
      return { filePaths: [selected], bookmarks: ['private-grant'] }
    },
  }
  const launch = () => {
    let invoke
    const origin = 'http://127.0.0.1:5174'
    const contents = { ipc: { handle: (_, handler) => { invoke = handler } }, mainFrame: {}, getURL: () => origin }
    const backups = createMacBackups({
      mas: true, app, dialog, origin, api: options.api, current: () => contents,
      instance: () => options.instance, token: () => options.token,
    })
    backups.attach(contents)
    backups.start()
    t.after(() => backups.stop())
    return {
      stop: backups.stop,
      call: async (...args) => {
        const reply = await invoke({ senderFrame: contents.mainFrame }, ...args)
        assert.doesNotMatch(JSON.stringify(reply), /private-grant|bookmark/)
        return reply
      },
    }
  }
  const first = launch()
  assert.equal((await first.call('get', id)).available, false)
  assert.ok((await first.call('save', id, config)).error)
  const { folder, selection } = await first.call('choose', id)
  assert.equal(folder, config.folder)
  assert.ok(selection)
  assert.ok((await first.call('save', other, config, selection)).error)
  assert.ok((await first.call('save', id, { ...config, folder: 'Otra' }, selection)).error)
  assert.ok((await first.call('save', id, { ...config, bookmark: 'fake' }, selection)).error)
  assert.equal((await first.call('save', id, config, selection)).available, true)
  assert.ok((await first.call('save', id, config, selection)).error)
  assert.equal((await first.call('save', id, { ...config, time: '12:00' })).available, true)
  await first.stop()
  const stored = JSON.parse(await readFile(path.join(userData, 'backup-schedules.json'), 'utf8'))
  assert.equal(stored[id].bookmark, 'private-grant')
  const next = launch()
  assert.equal((await next.call('get', id)).available, true)
  assert.equal((await next.call('get', other)).available, false)
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { headers: responseHeaders() }))
  const result = await next.call('run', id)
  assert.equal(result.state.error, null)
  assert.deepEqual(await readdir(path.join(selected, 'Perfil-' + id)), [result.state.lastFile])
  assert.deepEqual(access, Array.from({ length: access.length / 2 }, () => ['open', 'release']).flat())
})

test('MAS rejects other folders, stale permissions and symlinks, and releases access after a failed export', async t => {
  const { app, access, home, root, selected, options } = await sandbox(t)
  const drive = scopedCloudDrive(home, app.startAccessingSecurityScopedResource)
  assert.equal(drive.relativeFolder(root), '')
  assert.throws(() => drive.relativeFolder(home))
  assert.throws(() => drive.relativeFolder(root + '-other'))
  assert.equal(await drive.check('Facturamas', 'revoked'), false)
  await assert.rejects(drive.writeBackup(options, 'revoked'), /Vuelve a elegir/)
  assert.deepEqual(access, [])
  t.mock.method(globalThis, 'fetch', async () => { throw Error('offline') })
  await assert.rejects(drive.writeBackup(options, 'private-grant'), /servicio local/)
  assert.deepEqual(access, ['open', 'release'])
  await rename(selected, selected + '-old')
  await symlink(home, selected)
  await assert.rejects(drive.writeBackup(options, 'private-grant'), /no está disponible/)
  assert.deepEqual(access, ['open', 'release', 'open', 'release'])
  assert.equal(globalThis.fetch.mock.callCount(), 1)
})
