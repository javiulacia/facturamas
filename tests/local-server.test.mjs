import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { Writable } from 'node:stream'
import { once } from 'node:events'
import { createLocalServer } from '../desktop/local-server.mjs'

test('desktop serves only local assets and client-side routes, with a restricted policy', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'facturamas-assets-'))
  t.after(() => rmSync(dir, { recursive: true }))
  writeFileSync(join(dir, 'index.html'), 'test shell')
  writeFileSync(join(dir, 'main.js'), 'test script')
  if (process.platform !== 'win32') symlinkSync(join(dir, 'main.js'), join(dir, 'linked.js'))
  const host = '127.0.0.1:5174'
  const server = createLocalServer(dir, 'http://' + host, 'http://127.0.0.1:3001')
  async function request(url, method = 'GET', authority = host) {
    let code, headers, body = ''
    const res = new Writable({ write(chunk, _, done) { body += chunk; done() } })
    res.writeHead = (status, values) => { code = status; headers = values }
    const done = once(res, 'finish')
    server.emit('request', { url, method, headers: { host: authority } }, res)
    await done
    return { code, headers, body }
  }
  assert.equal((await request('/settings')).body, 'test shell')
  const js = await request('/main.js?v=3')
  assert.equal(js.body, 'test script')
  assert.match(js.headers['Content-Security-Policy'], /script-src 'self';/)
  assert.equal(js.headers['X-Content-Type-Options'], 'nosniff')
  assert.equal((await request('/main.js', 'POST')).code, 405)
  assert.equal((await request('/', 'GET', 'other.invalid')).code, 403)
  assert.equal((await request('/%')).code, 400)
  assert.equal((await request('/invalid%00name')).code, 403)
  assert.equal((await request('/%2e%2e/test')).code, 403)
  if (process.platform !== 'win32') assert.equal((await request('/linked.js')).code, 404)
})
