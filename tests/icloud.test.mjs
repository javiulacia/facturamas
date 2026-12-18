import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cloudDrive } from '../desktop/mac/icloud.mjs'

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
    'content-type': 'application/json', 'x-facturamas-profile-id': id,
    'x-facturamas-profile-name': encodeURIComponent('../Río Norte /SL'), 'x-facturamas-instance': 'test',
  }
}

test('Only complete exports of the requested profile from this instance are published', async t => {
  const { root, drive, options } = await setup(t)
  const body = JSON.stringify({ scope: 'profile', profileId: id })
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
