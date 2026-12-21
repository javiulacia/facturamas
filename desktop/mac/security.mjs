import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
export const intervals = [1, 5, 10, 15, 30, 60]
const methods = ['macos', 'pin', 'password']
const options = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }

// Only messages created here may cross the IPC boundary.
export class SecurityError extends Error {}
export function securityMessage(error) {
  return error instanceof SecurityError ? error.message : 'No se pudo completar la operación de seguridad.'
}

function preferences(input) {
  if (!input || !methods.includes(input.method) || !intervals.includes(input.minutes) ||
      !Number.isSafeInteger(input.revision) || input.revision < 0 ||
      ![input.onStartup, input.autoLock, input.onSystemLock].every(value => typeof value === 'boolean')) {
    throw new SecurityError('Revisa el método y las opciones de bloqueo.')
  }
  const { method, minutes, revision, onStartup, autoLock, onSystemLock } = input
  return { method, minutes, revision, onStartup, autoLock, onSystemLock }
}

function validSecret(method, secret) {
  if (typeof secret !== 'string' || secret.length > 256) return false
  if (method === 'pin') return /^[0-9]{6,12}$/.test(secret)
  const length = Array.from(secret).length
  return method === 'password' && length >= 10 && length <= 128 && secret.trim().length > 0
}

async function hash(secret, salt) {
  const bytes = Buffer.from(secret)
  try {
    return await derive(bytes, Buffer.from(salt, 'hex'), 32, options)
  } finally { bytes.fill(0) }
}

function decode(bytes, storage) {
  if (!storage.isEncryptionAvailable()) throw Error()
  const data = JSON.parse(storage.decryptString(bytes))
  const policy = preferences(data.policy)
  const { verifier, locked, failures, retryAt } = data
  if (data.version !== 1 || typeof locked !== 'boolean' || !Number.isSafeInteger(failures) ||
      failures < 0 || !Number.isSafeInteger(retryAt) || retryAt < 0 ||
      (policy.method === 'macos' ? verifier !== null :
        !/^[0-9a-f]{32}$/.test(verifier?.salt) || !/^[0-9a-f]{64}$/.test(verifier?.digest))) throw Error()
  return { version: 1, policy, verifier, locked, failures, retryAt }
}

// This policy belongs to the macOS account. It is needed before starting
// MongoDB or selecting a billing profile and never travels in profile backups.
export function createSecurity({ directory, storage, system }) {
  const file = path.join(directory, 'security.bin')
  let record
  let warning
  let saving = false
  try {
    if (fs.statSync(file).size > 16384) throw Error()
    record = decode(fs.readFileSync(file), storage)
  } catch (error) {
    if (error.code !== 'ENOENT') warning = 'No se pudieron leer los ajustes. Usa macOS y revisa Configuración → Seguridad.'
    let minutes = 5
    try {
      const legacy = Number(fs.readFileSync(path.join(directory, 'lock-minutes'), 'utf8'))
      if (intervals.includes(legacy)) minutes = legacy
    } catch { /* First launch */ }
    const policy = { method: 'macos', onStartup: true, autoLock: true, minutes, onSystemLock: true, revision: 0 }
    record = { version: 1, policy, locked: true, failures: 0, retryAt: 0, verifier: null }
  }

  function store(next) {
    const temp = file + '.' + randomUUID()
    try {
      if (!storage.isEncryptionAvailable()) throw Error()
      const encrypted = storage.encryptString(JSON.stringify(next))
      fs.writeFileSync(temp, encrypted, { flag: 'wx', mode: 0o600, flush: true })
      fs.renameSync(temp, file)
      record = next
      warning = undefined
    } catch {
      try { fs.unlinkSync(temp) } catch { /* No temporary file */ }
      throw new SecurityError('No se pudieron guardar los ajustes. Comprueba el Llavero y el espacio disponible.')
    }
  }

  function view() {
    return { ...record.policy, touchID: system.canPromptTouchID() }
  }

  async function save(input, current) {
    const policy = preferences(input)
    const secret = input.secret
    if (saving || policy.revision !== record.policy.revision || !current()) {
      throw new SecurityError('La configuración ha cambiado. Vuelve a abrir Seguridad.')
    }
    let verifier = record.verifier
    if (policy.method === 'macos') verifier = null
    else if (policy.method !== record.policy.method || secret !== undefined) {
      if (!validSecret(policy.method, secret)) {
        throw new SecurityError(policy.method === 'pin' ? 'El PIN debe tener de 6 a 12 dígitos.' :
          'Introduce una contraseña de 10 a 128 caracteres.')
      }
      verifier = null
    }
    saving = true
    try {
      try {
        await system.promptTouchID('cambiar los ajustes de seguridad de Facturamas')
      } catch {
        throw new SecurityError('macOS no ha autorizado los cambios. Se mantienen los ajustes anteriores.')
      }
      if (!current()) throw new SecurityError('La sesión se ha bloqueado. Vuelve a intentarlo.')
      if (policy.method !== 'macos' && !verifier) {
        const salt = randomBytes(16).toString('hex')
        const digest = await hash(secret, salt)
        verifier = { salt, digest: digest.toString('hex') }
        digest.fill(0)
      }
      if (!current()) throw new SecurityError('La sesión se ha bloqueado. Vuelve a intentarlo.')
      policy.revision++
      store({ version: 1, policy, locked: true, verifier, failures: 0, retryAt: 0 })
      return view()
    } finally { saving = false }
  }

  function retryAfter() {
    return Math.max(0, Math.ceil((record.retryAt - Date.now()) / 1000))
  }

  async function authenticate(request, current) {
    if (request?.action === 'macos') {
      try {
        await system.promptTouchID('acceder al almacenamiento local de Facturamas')
      } catch {
        throw new SecurityError('macOS no ha autorizado el acceso. Puedes volver a intentarlo.')
      }
    } else {
      const { verifier, policy } = record
      if (request?.action !== 'secret' || !verifier || !validSecret(policy.method, request.secret)) {
        throw new SecurityError('Comprueba el método de desbloqueo y vuelve a intentarlo.')
      }
      if (retryAfter()) throw new SecurityError('Espera antes de volver a intentarlo o utiliza macOS.')
      const digest = await hash(request.secret, verifier.salt)
      const valid = timingSafeEqual(digest, Buffer.from(verifier.digest, 'hex'))
      digest.fill(0)
      if (!current()) return
      if (!valid) {
        const failures = record.failures + 1
        const delay = failures < 3 ? 0 : Math.min(300, 5 * 2 ** (failures - 3))
        // Apply the delay in memory even if writing to disk fails.
        record = { ...record, failures, retryAt: Date.now() + delay * 1000 }
        store(record)
        throw new SecurityError(policy.method === 'pin' ? 'PIN incorrecto.' : 'Contraseña incorrecta.')
      }
    }
    if (!current()) return
    if (!record.locked) {
      // Do not open with a reusable automatic grant after a failed write.
      store({ ...record, locked: true, failures: 0, retryAt: 0 })
    } else if (record.failures) {
      try { store({ ...record, failures: 0, retryAt: 0 }) }
      catch { /* A stale retry delay must not prevent a verified login. */ }
    }
  }

  return {
    view, save, authenticate, retryAfter,
    get warning() { return warning },
    // A clean exit while unlocked grants exactly one automatic startup.
    // While running, even a force quit cannot undo a manual or timed lock.
    consumeStartup() {
      if (record.policy.onStartup || record.locked) return false
      try {
        store({ ...record, locked: true })
        return true
      } catch { return false }
    },
    finishUnlocked() {
      if (!record.policy.onStartup) {
        try { store({ ...record, locked: false }) }
        catch { /* Require authentication on next launch. */ }
      }
    },
  }
}
