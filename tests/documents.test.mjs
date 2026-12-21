import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createDocuments } from '../desktop/mac/documents.mjs'

const profile = 'a'.repeat(24)
const other = 'b'.repeat(24)
const expense = 'c'.repeat(24)
const original = Buffer.from('%PDF-1.6\nexample')
const sha = data => createHash('sha256').update(data).digest('hex')
const api = 'http://127.0.0.1:3001'
const origin = 'http://127.0.0.1:5174'
const headers = data => ({
  'x-facturamas-profile-id': profile, 'x-facturamas-instance': 'test-instance',
  'x-facturamas-sha256': sha(data), 'content-type': 'application/pdf', 'content-length': String(data.length),
  'content-disposition': "attachment; filename*=UTF-8''..%2F..%2FMen%C3%BA%20de%20prueba.pdf",
})

async function setup(t, mas = false) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'fm-documents-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const data = path.join(home, 'Facturamas')
  const cloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  const custom = path.join(home, 'Archivos')
  await mkdir(data)
  await mkdir(custom)
  const state = { home, data, cloud, custom, online: true, grants: 0, responses: [], confirms: [],
    picker: { filePaths: [custom], bookmarks: ['private bookmark'] }, opened: [] }
  const mainFrame = {}
  let handler
  const contents = { ipc: { handle(channel, fn) { assert.equal(channel, 'documents:expenses'); handler = fn } },
    mainFrame, isDestroyed: () => false, getURL: () => origin + '/settings' }
  const app = {
    getPath: key => key === 'userData' ? data : home,
    startAccessingSecurityScopedResource(bookmark) {
      if (state.revoked || bookmark !== 'private bookmark') throw Error('private')
      state.grants++
      return () => { state.grants-- }
    },
  }
  state.launch = () => {
    const service = createDocuments({ app, api, origin, mas, current: () => contents, instance: () => 'test-instance',
      token: () => 'token', dialog: { showOpenDialog: async () => state.picker }, probe: async () => state.online,
      shell: { openPath: async folder => { state.opened.push(folder); return '' } } })
    service.start()
    service.attach(contents, {})
    return service
  }
  state.service = state.launch()
  state.call = async (action, input, id = profile, senderFrame = mainFrame) => {
    const result = await handler({ senderFrame }, action, id, input)
    if (!result.ok) throw Error(result.error)
    return result.value
  }
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.headers['X-Facturamas-Token'], 'token')
    assert.equal(opts.redirect, 'error')
    const base = api + '/api/expenses/' + expense + '/'
    if (url.href === base + 'copied') {
      assert.equal(opts.method, 'POST')
      state.confirms.push(JSON.parse(opts.body))
      return new Response(null, { status: state.confirmStatus ?? 204, headers: headers(original) })
    }
    assert.equal(url.href, base + 'pdf')
    return state.responses.shift() ?? new Response(original, { headers: headers(original) })
  })
  return state
}

test('disco local inicial por perfil, sin escribir al consultar, y apertura de Finder', async t => {
  const { call, data, opened } = await setup(t)
  const local = await call('get')
  assert.equal(local.destination, 'local')
  assert.equal(local.cloudAvailable, false)
  assert.equal(local.folder, path.join(data, 'Documentos', 'Gastos', 'Perfil-' + profile))
  assert.deepEqual(await readdir(data), [])
  assert.notEqual((await call('get', undefined, other)).folder, local.folder)
  await call('reveal')
  assert.deepEqual(opened, [local.folder])
  assert.deepEqual(await readdir(local.folder), [])
})

test('copia íntegra, con nombre seguro y permisos privados, sin duplicados al reintentar la confirmación', async t => {
  const state = await setup(t)
  const { call, confirms } = state
  const { folder } = await call('get')
  state.confirmStatus = 409
  await assert.rejects(call('copy', expense), /confirmar/)
  state.confirmStatus = 204
  await call('copy', expense)
  const files = await readdir(folder)
  assert.equal(files.length, 1)
  assert.match(files[0].normalize('NFC'), /^Menú-de-prueba-[a-f0-9]{24}-[a-f0-9]{12}\.pdf$/)
  const file = path.join(folder, files[0])
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual(await readFile(file), original)
  assert.deepEqual(confirms, Array(2).fill({ sha256: sha(original) }))
  await writeFile(file, 'user edit')
  await assert.rejects(call('copy', expense), /archivo diferente/)
  assert.equal(await readFile(file, 'utf8'), 'user edit')
  assert.equal(confirms.length, 2)
})

test('iCloud Drive solo si está disponible, sin cambiar a local en silencio ni mover copias anteriores', async t => {
  const state = await setup(t)
  const { call, cloud } = state
  const local = await call('get')
  await call('copy', expense)
  const save = { destination: 'icloud', revision: 0 }
  await assert.rejects(call('save', save), /iCloud/)
  await assert.rejects(stat(cloud), { code: 'ENOENT' })
  await mkdir(cloud, { recursive: true })
  state.online = false
  await assert.rejects(call('save', save), /iCloud/)
  state.online = true
  const view = await call('save', save)
  assert.equal(view.folder, 'iCloud Drive/Facturamas/Gastos/Perfil-' + profile)
  assert.equal((await call('get', undefined, other)).destination, 'local')
  state.launch()
  assert.deepEqual(await call('get'), view)
  state.online = false
  await assert.rejects(call('copy', expense), /iCloud/)
  assert.equal(state.confirms.length, 1)
  const remote = path.join(cloud, 'Facturamas', 'Gastos', 'Perfil-' + profile)
  assert.deepEqual(await readdir(remote), [])
  state.online = true
  for (const [type, hex] of [['image/png', '89504e470d0a1a0a'], ['image/jpeg', 'ffd8ff']]) {
    const data = Buffer.from(hex, 'hex')
    state.responses.push(new Response(data, { headers: { ...headers(data), 'content-type': type } }))
    await call('copy', expense)
  }
  assert.deepEqual((await readdir(remote)).map(name => path.extname(name)).sort(), ['.jpg', '.png'])
  assert.equal((await readdir(local.folder)).length, 1)
})

test('la autorización del selector se vincula al perfil, destino y sesión y se puede restaurar la ruta inicial', async t => {
  const state = await setup(t)
  const { custom, call, service } = state
  const initial = await call('get')
  const { selection } = await call('choose', 'local')
  const save = { selection, destination: 'local', revision: 0 }
  await assert.rejects(call('save', save, other), /elegir/)
  await assert.rejects(call('save', { ...save, destination: 'icloud' }), /elegir/)
  await service.stop()
  await assert.rejects(call('get'), /Desbloquea/)
  service.start()
  await assert.rejects(call('save', save), /elegir/)
  const choice = await call('choose', 'local')
  state.picker = { canceled: true }
  assert.equal(await call('choose', 'local'), null)
  const saved = await call('save', { ...save, selection: choice.selection })
  assert.equal(saved.folder, path.join(custom, 'Perfil-' + profile))
  assert.equal(saved.custom, true)
  await assert.rejects(call('save', save), /cambiado/)
  await call('copy', expense)
  const restored = await call('save', { destination: 'local', revision: 1, root: '/ignored' })
  assert.equal(restored.folder, initial.folder)
  assert.equal((await readdir(saved.folder)).length, 1)
})

test('rechaza carpetas reemplazadas, enlaces y destinos iCloud presentados como locales', async t => {
  const state = await setup(t)
  const { custom, cloud, call } = state
  await mkdir(cloud, { recursive: true })
  state.picker.filePaths = [cloud]
  await assert.rejects(call('choose', 'local'), /iCloud/)
  state.picker.filePaths = [custom]
  await assert.rejects(call('choose', 'icloud'), /iCloud/)
  const { selection } = await call('choose', 'local')
  await call('save', { selection, destination: 'local', revision: 0 })
  await rename(custom, custom + '-old')
  await assert.rejects(call('copy', expense), /carpeta/)
  await symlink(cloud, custom)
  await assert.rejects(call('copy', expense), /carpeta/)
  assert.deepEqual(await readdir(cloud), [])
  assert.deepEqual(state.confirms, [])
})

test('solo se admite el adjunto del perfil y la instancia activos, íntegro y con tipo comprobado', async t => {
  const { call, responses, confirms, data } = await setup(t)
  await assert.rejects(call('copy', '../../secreto'), /gasto válido/)
  await assert.rejects(call('get', null, '../'), /Desbloquea/)
  await assert.rejects(call('get', null, profile, {}), /Desbloquea/)
  for (const invalid of [{ 'x-facturamas-sha256': '0'.repeat(64) }, { 'content-type': 'image/png' },
    { 'content-length': '0' }, { 'x-facturamas-profile-id': other }, { 'x-facturamas-instance': 'wrong' }]) {
    responses.push(new Response(original, { headers: { ...headers(original), ...invalid } }))
    await assert.rejects(call('copy', expense), /verificar/)
  }
  assert.deepEqual(confirms, [])
  assert.deepEqual(await readdir(data), [])
})

test('la edición de la tienda mantiene privada la autorización y la libera tras cada acceso', async t => {
  const state = await setup(t, true)
  const { call, cloud } = state
  await mkdir(cloud, { recursive: true })
  state.picker.filePaths = [cloud]
  assert.equal((await call('get')).requiresSelection, true)
  await assert.rejects(call('save', { destination: 'icloud', revision: 0 }), /elegir/)
  const choice = await call('choose', 'icloud')
  const saved = await call('save', { ...choice, destination: 'icloud', revision: 0 })
  assert(!JSON.stringify({ saved, choice }).includes('private bookmark'))
  state.launch()
  await call('copy', expense)
  assert.equal(state.grants, 0)
  state.revoked = true
  await assert.rejects(call('copy', expense), /elegir/)
  assert.equal(state.grants, 0)
})

test('al bloquear durante una copia se cancela la sesión antes de tocar el disco', async t => {
  const { call, responses, service, confirms, data } = await setup(t)
  const fetchResult = Promise.withResolvers()
  responses.push(fetchResult.promise)
  const copy = call('copy', expense)
  await assert.rejects(call('save', { destination: 'icloud', revision: 0 }), /guardando/)
  const stopped = service.stop()
  fetchResult.resolve(new Response(original, { headers: headers(original) }))
  await assert.rejects(copy, /Desbloquea/)
  await stopped
  assert.deepEqual(await readdir(data), [])
  assert.deepEqual(confirms, [])
})
