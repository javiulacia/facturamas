import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHacienda } from '../desktop/mac/hacienda.mjs'
import { probeSede, sede } from '../desktop/mac/aeat.mjs'

const origin = 'http://127.0.0.1:5189'
const a = '1'.repeat(24), b = '2'.repeat(24)
const ref = Buffer.from('local test identity A').toString('base64')
const ref2 = Buffer.from('local test identity B').toString('base64')
const certificate = { holder: 'Estudio Ejemplo', issuer: 'Pruebas', taxId: '*****0001',
  expiresAt: '2028-02-01T00:00:00Z', match: 'holder', status: 'valid', extra: 'private' }

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-identity-test-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const ipc = new EventEmitter()
  let handle
  ipc.handle = (_, h) => { handle = h }
  const state = { active: a, url: origin + '/settings', unlocked: true, instance: 'fake',
    native: async input => ({ ok: true, reference: input.reference || ref, trust: 'trusted', certificate }),
    network: async () => 'reachable', read: 0, calls: [], probes: 0 }
  const contents = Object.assign(new EventEmitter(), { ipc, mainFrame: {}, isDestroyed: () => false,
    getURL: () => state.url, executeJavaScriptInIsolatedWorld: () => state.active })
  const api = createHacienda({ root, origin, api: 'http://127.0.0.1:50001',
    current: () => state.unlocked ? contents : null, instance: () => 'fake', token: () => 'fake',
    read: async (target, options) => {
      state.read++
      assert.equal(options.redirect, 'error')
      assert.equal(target.pathname, '/api/profiles/' + state.active)
      return Response.json({ id: state.active, taxId: state.taxId ?? 'FICTICIO' }, { headers: { 'X-Facturamas-Instance': state.instance } })
    },
    native: async (_, input, signal) => { state.calls.push(input); return state.native(input, signal) },
    probe: signal => { state.probes++; return state.network(signal) } })
  api.attach(contents)
  const invoke = (action, previous, id = state.active, senderFrame = contents.mainFrame) =>
    handle({ sender: contents, senderFrame }, action, id, previous?.revision)
  return { invoke, state, api, root, contents }
}

test('solo el marco principal en Configuración, con sesión y perfil activo verificados', async t => {
  const { invoke, state } = setup(t)
  for (const id of ['../foo', b, 5]) assert.ok((await invoke('inspect', null, id)).error)
  assert.ok((await invoke('inspect', null, a, {})).error)
  assert.ok((await invoke('unknown')).error)
  for (const url of [origin + '/', 'https://otro.example/settings']) {
    state.url = url
    assert.ok((await invoke('inspect')).error)
  }
  state.url = origin + '/settings'
  state.unlocked = false
  assert.ok((await invoke('inspect')).error)
  assert.equal(state.read, 0)
  state.unlocked = true
  state.instance = 'other'
  assert.ok((await invoke('inspect')).error)
  assert.deepEqual(state.calls, [])
})

test('dos perfiles, una referencia opaca por perfil y equipo, sin credenciales ni metadatos en disco', async t => {
  const { invoke, state, root } = setup(t)
  const view = await invoke('select', await invoke('inspect'))
  assert.ok(view.linked)
  assert.equal(view.certificate.taxId, '*****0001')
  assert.ok(!JSON.stringify(view).includes(ref))
  assert.ok(!JSON.stringify(view).includes('private'))
  const file = path.join(root, 'hacienda-identities', a + '.ref')
  assert.equal(fs.readFileSync(file, 'utf8'), ref)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  state.active = b
  assert.equal((await invoke('inspect')).linked, false)
  assert.equal((await invoke('check', view)).error, 'stale')
  state.native = async () => ({ ok: true, reference: ref2, certificate })
  await invoke('import', await invoke('inspect'))
  state.active = a
  const restored = await invoke('inspect')
  assert.equal(restored.problem, 'notFound')
  assert.equal(restored.certificate, undefined)
  assert.equal(state.calls.at(-1).reference, ref)
  assert.equal(state.probes, 0)
  await invoke('unlink', restored)
  assert.equal(fs.existsSync(file), false)
  assert.equal(fs.readFileSync(path.join(root, 'hacienda-identities', b + '.ref'), 'utf8'), ref2)
  assert.deepEqual(state.calls.map(c => c.operation), ['select','import','inspect'])
})

test('un fallo de importación conserva la identidad. Cambiarla invalida la prueba', async t => {
  const { invoke, state } = setup(t)
  const linked = await invoke('select', await invoke('inspect'))
  const result = await invoke('check', linked)
  assert.equal(result.results.identity.code, 'manual')
  assert.equal(result.results.local.code, 'trusted')
  for (const r of Object.values(result.results)) assert.ok(Number.isFinite(Date.parse(r.at)))
  for (const error of ['invalidFile','noPrivateKey','wrongPassword','denied','cancelled','ambiguous','duplicate']) {
    state.native = async () => ({ ok: false, error })
    assert.deepEqual(await invoke('import', result), { error })
  }
  state.native = async () => ({ ok: true, reference: ref2, certificate })
  const changed = await invoke('select', result)
  assert.equal(changed.results, undefined)
  assert.equal((await invoke('check', result)).error, 'stale')
  assert.equal(state.probes, 1)
})

test('denegación, caducidad y confianza local se distinguen de la conexión pública', async t => {
  const { invoke, state } = setup(t)
  let view = await invoke('select', await invoke('inspect'))
  for (const code of ['denied','notFound','noPrivateKey','expired','notYetValid','untrusted','unknown']) {
    state.native = async () => ['denied','notFound','noPrivateKey'].includes(code) ? { ok: false, error: code }
      : { ok: true, reference: ref, trust: code, certificate: { ...certificate, status: ['expired','notYetValid'].includes(code) ? code : 'valid' } }
    view = await invoke('check', view)
    assert.equal(view.results.local.code, code)
    assert.equal(view.results.network.code, 'reachable')
    assert.equal(view.results.identity.code, 'manual')
  }
})

test('no se vincula ni devuelve un resultado tras cambio de perfil, bloqueo o cierre', async t => {
  for (const action of ['select', 'check']) {
    const { invoke, state, api, root } = setup(t)
    const view = await invoke('inspect')
    const started = Promise.withResolvers(), end = Promise.withResolvers()
    const wait = async () => { started.resolve(); await end.promise }
    state.native = async () => { await wait(); return { ok: true, reference: ref, certificate } }
    state.network = async () => { await wait(); return 'reachable' }
    const result = invoke(action, view)
    await started.promise
    if (action === 'check') api.stop()
    else state.active = b
    end.resolve()
    assert.ok((await result).error)
    assert.deepEqual(fs.readdirSync(root), [])
  }
})

test('impide vincular al restaurar sobre el mismo ID o si la respuesta filtra un NIF', async t => {
  const { invoke, state, root } = setup(t)
  const view = await invoke('inspect')
  state.native = async () => ({ ok: true, reference: ref, certificate: { ...certificate, taxId: 'B00000001' } })
  assert.ok((await invoke('select', view)).error)
  state.native = async () => {
    state.taxId = 'otro'
    return { ok: true, reference: ref, certificate }
  }
  assert.equal((await invoke('select', view)).error, 'stale')
  assert.deepEqual(fs.readdirSync(root), [])
})

test('HEAD HTTPS fijo sin TLS cliente ni redirecciones. Un 200 solo acredita conexión', async () => {
  const cases = [[200,'reachable'],[302,'redirect'],[403,'accessDenied'],[503,'http'],
    ['ECONNREFUSED','offline'],['UNABLE_TO_VERIFY_LEAF_SIGNATURE','tls'],['CERT_HAS_EXPIRED','tls'],[0,'timeout']]
  for (const [result, expected] of cases) {
    const request = (url, options, cb) => {
      assert.equal(url, sede)
      assert.equal(url, 'https://sede.agenciatributaria.gob.es/Sede/inicio.html')
      assert.deepEqual(options, { method: 'HEAD', agent: false, rejectUnauthorized: true, minVersion: 'TLSv1.2' })
      const req = new EventEmitter()
      req.destroy = () => {}
      req.end = () => queueMicrotask(() => {
        if (typeof result === 'string') req.emit('error', { code: result })
        else if (result) cb({ socket: { authorized: true }, statusCode: result, destroy() {} })
      })
      return req
    }
    assert.equal(await probeSede(new AbortController().signal, request, 20), expected)
  }
  assert.equal(await probeSede(AbortSignal.abort()), 'cancelled')
})
