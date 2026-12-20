import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const rootUnavailable = 'iCloud Drive no está disponible o no permite escribir en este Mac.'
const invalidFolder = 'Elige una carpeta dentro de iCloud Drive, sin enlaces simbólicos.'

// A local folder can survive signing out. Ask macOS about the actual directory.
// The script is constant, and no user or profile input is evaluated.
export async function isiCloudDrive() {
  const script = `ObjC.import('Foundation')
    const root = $.NSHomeDirectory().stringByAppendingPathComponent('Library/Mobile Documents/com~apple~CloudDocs')
    $.NSFileManager.defaultManager.isUbiquitousItemAtURL($.NSURL.fileURLWithPathIsDirectory(root, true))`
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 5000 })
  return stdout.trim() === 'true'
}

// A sandboxed app can receive a container home from macOS. Only compare the
// selected path against this prefix. Never probe the user's whole iCloud Drive.
export function scopedCloudDrive(home, startAccess) {
  const userHome = home.replace(/\/Library\/Containers\/[^/]+\/Data\/?$/, '')
  const root = path.join(userHome, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  const reselect = 'Vuelve a elegir la carpeta de iCloud Drive para autorizar el acceso.'

  function relativeFolder(selected) {
    if (!selected || !path.isAbsolute(selected) || path.normalize(selected) !== selected) throw Error(invalidFolder)
    const folder = path.relative(root, selected)
    if (folder === '..' || folder.startsWith('../') || path.isAbsolute(folder)) throw Error(invalidFolder)
    return folder
  }

  async function withAccess(folder, bookmark, operation) {
    const selected = path.resolve(root, folder)
    if (relativeFolder(selected) !== folder || typeof bookmark !== 'string' || !bookmark) throw Error(reselect)
    let release
    try { release = startAccess(bookmark) } catch { throw Error(reselect) }
    if (typeof release !== 'function') throw Error(reselect)
    try {
      // The selected folder itself must still exist. Never recreate a stale
      // grant or follow a replaced path to another destination.
      const drive = cloudDrive(selected, async () => await realpath(selected) === selected, true)
      return await operation(drive)
    } finally { release() }
  }

  return {
    relativeFolder,
    check: (folder, bookmark) => withAccess(folder, bookmark, drive => drive.check()).catch(() => false),
    writeBackup: (options, bookmark) => withAccess(options.folder, bookmark, drive =>
      drive.writeBackup({ ...options, folder: '' })),
  }
}

export function cloudDrive(root, probe = isiCloudDrive, scoped = false) {
  async function check() {
    try {
      if (!(await lstat(root)).isDirectory() || !await probe()) return false
      await access(root, constants.R_OK | constants.W_OK | constants.X_OK)
      return true
    } catch { return false }
  }

  async function relativeFolder(selected) {
    if (!await check()) throw Error(rootUnavailable)
    const folder = path.relative(await realpath(root), await realpath(selected))
    if (folder === '..' || folder.startsWith('../') || path.isAbsolute(folder)) throw Error(invalidFolder)
    return folder
  }

  // Never create a missing iCloud root or follow a replaced subdirectory outside it.
  async function destination(folder, profileId) {
    if (!/^[a-f0-9]{24}$/.test(profileId)) throw Error('Perfil no válido.')
    if (!await check()) throw Error(rootUnavailable)
    // Resolve macOS aliases such as /var -> /private/var once, above the root.
    let target = scoped ? root : path.join(await realpath(path.dirname(root)), path.basename(root))
    let directory
    const parts = folder === '' ? [] : folder.split('/')
    for (const part of [...parts, 'Perfil-' + profileId]) {
      if (!part || part === '.' || part === '..' || part.includes('\\')) throw Error(invalidFolder)
      target = path.join(target, part)
      try { await mkdir(target, { mode: 0o700 }) } catch (error) {
        if (error.code !== 'EEXIST') throw Error('No se pudo crear la carpeta de copias en iCloud Drive.')
      }
      directory = await lstat(target)
      if (!directory.isDirectory()) throw Error(invalidFolder)
    }
    // Fetching or writing a large export can take minutes. Verify the same
    // directory still exists before creating, publishing or deleting a file.
    async function unchanged() {
      try {
        const info = await lstat(target)
        return info.dev === directory.dev && info.ino === directory.ino && await realpath(target) === target
      } catch { return false }
    }
    return { target, unchanged }
  }

  async function writeBackup({ api, instance, token, profileId, folder, signal }) {
    if (!token || !instance || signal.aborted) throw Error('Desbloquea Facturamas para crear la copia.')
    const { target, unchanged } = await destination(folder, profileId)
    const url = new URL('/api/settings/backup?scope=profile', api)
    const response = await fetch(url, {
      headers: { 'X-Profile-Id': profileId, 'X-Facturamas-Token': token }, redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    }).catch(() => { throw Error('No se pudo obtener la copia del servicio local de Facturamas.') })
    if (response.status !== 200 || !response.body || response.headers.get('x-facturamas-instance') !== instance ||
        response.headers.get('x-facturamas-profile-id') !== profileId ||
        response.headers.get('x-facturamas-backup-version') !== '5' ||
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      await response.body?.cancel()
      throw Error('No se pudo obtener una copia independiente de este perfil.')
    }

    const nonce = randomUUID()
    const temp = path.join(target, '.' + nonce + '.partial')
    let handle
    try {
      const name = decodeURIComponent(response.headers.get('x-facturamas-profile-name') || '')
        .replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60).replace(/^-|-$/g, '') || 'Perfil'
      const stamp = new Date().toISOString().replaceAll(':', '-')
      const file = 'Facturamas-' + name + '-' + stamp + '-' + nonce.slice(0, 8) + '.json'
      if (!await unchanged()) throw Error(invalidFolder)
      signal.throwIfAborted()
      handle = await open(temp, 'wx', 0o600)
      const stream = handle.createWriteStream({ flush: true })
      await pipeline(response.body, stream, { signal })
      if (stream.bytesWritten === 0 || !await unchanged()) throw Error()
      signal.throwIfAborted()
      await rename(temp, path.join(target, file))
      return file
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {})
        if (await unchanged()) await unlink(temp).catch(() => {})
      } else {
        await response.body?.cancel().catch(() => {})
      }
      if (error.code === 'ENOSPC') throw Error('No queda espacio para guardar la copia.')
      throw Error('No se pudo completar la copia en iCloud Drive. Revisa la carpeta y los permisos.')
    }
  }

  return { check, relativeFolder, writeBackup }
}
