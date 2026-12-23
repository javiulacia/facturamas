import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { probeSede } from './aeat.mjs'

const errors = new Set(['cancelled', 'denied', 'notFound', 'noPrivateKey', 'wrongPassword', 'invalidFile', 'ambiguous', 'duplicate', 'unavailable'])
const validRef = value => typeof value === 'string' && value.length >= 16 && value.length <= 8192 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)
const now = () => new Date().toISOString()
const failure = error => ({ error: errors.has(error) ? error : 'unavailable' })

function runHelper(executable, input, signal) {
  return new Promise(resolve => {
    const child = execFile(executable, [], {
      signal, timeout: 180000, maxBuffer: 32768, env: { LANG: 'es_ES.UTF-8' },
    }, (error, output) => {
      // System errors can contain private paths. Do not log or forward them.
      if (!error) {
        try { return resolve(JSON.parse(output)) } catch { /* malformed response */ }
      }
      resolve(failure(error?.killed ? 'cancelled' : 'unavailable'))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(input))
  })
}

// Project the response onto an explicit schema. In particular the opaque
// reference never leaves main and no arbitrary helper data crosses IPC.
function metadata(info) {
  const name = value => typeof value === 'string' && value.length <= 384 && !/[\x00-\x1f\x7f]/.test(value)
  const masked = value => value == null || (name(value) && /^\*{5}[A-Z0-9]{4}$/.test(value))
  if (!info || !name(info.holder) || !name(info.issuer) || !name(info.expiresAt) ||
      !Number.isFinite(Date.parse(info.expiresAt)) || !['valid','expired','notYetValid'].includes(info.status) ||
      !['holder','represented','mismatch','unknown'].includes(info.match) ||
      !masked(info.taxId) || !masked(info.representedTaxId) || (info.represented != null && !name(info.represented))) {
    throw Error()
  }
  const { holder, issuer, expiresAt, status, match, taxId, represented, representedTaxId } = info
  return { holder, issuer, expiresAt, status, match, taxId, represented, representedTaxId }
}

function referenceStore(root) {
  const folder = path.join(root, 'hacienda-identities')
  const file = id => path.join(folder, id + '.ref')
  return {
    read(id) {
      try {
        const stat = fs.lstatSync(file(id))
        if (!stat.isFile() || stat.size > 8192) return ''
        return fs.readFileSync(file(id), 'utf8')
      } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    },
    write(id, value) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      if (!fs.lstatSync(folder).isDirectory()) throw Error()
      const tmp = file(id) + '.' + randomUUID()
      fs.writeFileSync(tmp, value, { flag: 'wx', mode: 0o600 })
      try { fs.renameSync(tmp, file(id)) } finally { fs.rmSync(tmp, { force: true }) }
    },
    unlink(id) { fs.rmSync(file(id), { force: true }) },
  }
}

export function createHacienda({ root, executable, api, origin, current, instance, token, native = runHelper,
  probe = probeSede, read = fetch }) {
  const refs = referenceStore(root)
  let job, view
  let epoch = 0
  function invalidate() {
    epoch++
    view = undefined
    job?.abort()
    job = undefined
  }

  function attach(contents) {
    contents.on('destroyed', invalidate)
    contents.on('did-start-navigation', details => {
      if (details.isMainFrame) invalidate()
    })
    contents.ipc.on('hacienda:leave', event => {
      if (event.senderFrame === contents.mainFrame) invalidate()
    })
    contents.ipc.handle('hacienda:identity', async (event, action, id, revision) => {
      if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) ||
          !['inspect', 'check', 'select', 'import', 'unlink'].includes(action)) return { error: 'session' }
      const launched = instance()
      const session = epoch
      const active = new AbortController()
      const { signal } = active
      function authorize() {
        if (signal.aborted || session !== epoch || current() !== contents || contents.isDestroyed() || event.sender !== contents ||
            event.senderFrame !== contents.mainFrame || !token() || !launched || launched !== instance()) throw Error()
        const url = new URL(contents.getURL())
        if (url.origin !== origin || url.pathname !== '/settings') throw Error()
      }
      async function guard() {
        authorize()
        // The active desktop workspace persists its selection here. Read it
        // independently of the caller, in an isolated JS world.
        const selected = await contents.executeJavaScriptInIsolatedWorld(1002, [
          { code: `(() => {
            const workspace = document.querySelector('.fm-workspace')?.dataset.profile
            const pane = document.querySelector('.fm-scroll[data-path="/settings"]:not([hidden]) .tax-identity')
            return pane && workspace === localStorage.getItem('invoices.activeProfileId') ? workspace : null
          })()` },
        ])
        authorize()
        if (selected !== id) throw Error()
      }
      async function profileData() {
        authorize()
        const response = await read(new URL('/api/profiles/' + id, api), {
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
          headers: { 'X-Facturamas-Token': token(), 'X-Profile-Id': id },
        })
        if (response.status !== 200 || response.headers.get('x-facturamas-instance') !== launched) throw Error()
        const profile = await response.json()
        if (profile.id !== id || typeof profile.taxId !== 'string' || profile.taxId.length > 100) throw Error()
        await guard()
        return { taxId: profile.taxId, stamp: JSON.stringify([profile.type, profile.taxId, profile.createdAt, profile.updatedAt]) }
      }
      try {
        await guard()
        if (job) return { error: 'busy' }
        job = active
        const ref = refs.read(id)
        if (action !== 'inspect' && (!view || view.revision !== revision || view.id !== id || view.ref !== ref)) {
          return { error: 'stale' }
        }
        const profile = await profileData()
        if (action !== 'inspect' && profile.stamp !== view?.stamp) return { error: 'stale' }

        async function unchanged() {
          const latest = await profileData()
          return latest.stamp === profile.stamp && refs.read(id) === ref
        }

        function present(reference, certificate, problem) {
          authorize()
          view = { revision: randomUUID(), id, ref: reference, stamp: profile.stamp }
          return { revision: view.revision, linked: reference !== null, certificate, problem }
        }
        if (action === 'unlink') {
          refs.unlink(id)
          return present(null)
        }
        const linking = action === 'select' || action === 'import'
        const run = async () => {
          if (!linking && !validRef(ref)) return { error: ref === null ? 'unlinked' : 'notFound' }
          const result = await native(executable, {
            operation: action, taxId: profile.taxId, ...(!linking && { reference: ref }),
          }, signal)
          if (result?.ok !== true) return failure(result?.error)
          if (!validRef(result.reference) || (!linking && result.reference !== ref)) return failure('notFound')
          return { certificate: metadata(result.certificate), reference: result.reference, trust: result.trust }
        }
        if (action === 'check') {
          const [local, network] = await Promise.all([
            run().catch(() => failure()).then(result => ({ ...result, at: now() })),
            probe(signal).then(code => ({ code, at: now() })),
          ])
          if (!await unchanged()) return { error: 'stale' }
          const code = local.error || (local.certificate.status !== 'valid' ? local.certificate.status :
            local.trust === 'trusted' ? 'trusted' : local.trust === 'untrusted' ? 'untrusted' : 'unknown')
          return { ...present(ref, local.certificate, ref !== null ? local.error : undefined),
            results: { local: { code, at: local.at }, network, identity: { code: 'manual', at: now() } } }
        }
        if (ref === null && action === 'inspect') return present(null)
        const result = await run()
        if (!await unchanged()) return { error: 'stale' }
        if (linking) {
          if (result.error) return failure(result.error)
          refs.write(id, result.reference)
          return present(result.reference, result.certificate)
        }
        return present(ref, result.certificate, result.error)
      } catch {
        try { authorize() } catch { return { error: 'session' } }
        return failure()
      } finally {
        if (job === active) job = undefined
      }
    })
  }
  return { attach, stop: invalidate }
}
