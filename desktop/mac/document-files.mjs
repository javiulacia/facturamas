import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'

export class DocumentError extends Error {}
const invalidFolder = 'Comprueba que la carpeta siga disponible, sin enlaces simbólicos, o vuelve a elegirla.'
const invalidFile = 'No se pudo verificar el justificante guardado en este perfil.'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

export async function writableFolder(folder) {
  try {
    if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== folder) throw Error()
    await access(folder, constants.R_OK | constants.W_OK | constants.X_OK)
  } catch { throw new DocumentError(invalidFolder) }
}

// Never recreate a missing external disk, user-selected folder or iCloud root.
// The components below the trusted root are fixed by the main process.
export async function documentFolder(root, parts) {
  await writableFolder(root)
  let folder = root
  for (const part of parts) {
    if (!part || path.basename(part) !== part || part === '..' || part === '.') throw new DocumentError(invalidFolder)
    folder = path.join(folder, part)
    try { await mkdir(folder, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    await writableFolder(folder)
  }
  return folder
}

function filename(disposition, expenseId, digest, suffix) {
  // Retain a readable label, never a path or an extension from the response.
  let name = ''
  const encoded = /filename\*=utf-8''([^;]+)/i.exec(disposition)
  try {
    name = encoded ? decodeURIComponent(encoded[1]) : /filename="?([^";]+)/i.exec(disposition)?.[1] || ''
  } catch { /* Use the generic name */ }
  const base = path.parse(name.replaceAll('\\', '/')).name.normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40).replace(/^-|-$/g, '') || 'Justificante'
  return base + '-' + expenseId + '-' + digest.slice(0, 12) + suffix
}

// Read back only what the local API committed. IPC never supplies raw bytes,
// filenames, an arbitrary URL or a file path for the native writer.
export async function loadReceipt({ api, token, instance, profileId, expenseId, signal }) {
  const url = new URL('/api/expenses/' + expenseId + '/', api)
  const headers = { 'X-Profile-Id': profileId, 'X-Facturamas-Token': token }
  const options = { headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) }
  const response = await fetch(new URL('pdf', url), options)
  const length = Number(response.headers.get('content-length'))
  const digest = response.headers.get('x-facturamas-sha256')
  const type = response.headers.get('content-type')?.split(';')[0]
  if (response.status !== 200 || !Number.isSafeInteger(length) || length < 1 || length > 15 * 1024 * 1024 ||
      response.headers.get('x-facturamas-profile-id') !== profileId ||
      response.headers.get('x-facturamas-instance') !== instance || !/^[a-f0-9]{64}$/.test(digest)) {
    await response.body?.cancel()
    throw new DocumentError(invalidFile)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  let suffix
  if (type === 'application/pdf' && bytes.subarray(0, 5).toString() === '%PDF-') suffix = '.pdf'
  if (type === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') suffix = '.png'
  if (type === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') suffix = '.jpg'
  if (!suffix || bytes.length !== length || sha(bytes) !== digest) throw new DocumentError(invalidFile)
  const name = filename(response.headers.get('content-disposition'), expenseId, digest, suffix)
  return {
    bytes, digest, name,
    async confirm() {
      const result = await fetch(new URL('copied', url), {
        ...options, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha256: digest }),
      })
      if (result.status !== 204 || result.headers.get('x-facturamas-instance') !== instance ||
          result.headers.get('x-facturamas-profile-id') !== profileId) {
        throw new DocumentError('El archivo se escribió, pero falta confirmar la copia. Vuelve a intentarlo en Gastos.')
      }
    },
  }
}

export async function writeReceipt(folder, receipt, authorize) {
  const file = path.join(folder, receipt.name)
  const noFollow = constants.O_NOFOLLOW
  await writableFolder(folder)
  authorize()
  let handle
  let created
  try {
    try {
      handle = await open(file, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | noFollow, 0o600)
      created = await handle.stat()
      authorize()
      await handle.writeFile(receipt.bytes)
      await handle.sync()
    } catch (error) {
      // A retry after interruption may find the complete original on disk.
      // Keep user edits and unrelated files intact, even on a name collision.
      if (handle || error.code !== 'EEXIST') throw error
      if (!(await lstat(file)).isFile()) throw new DocumentError(invalidFolder)
      handle = await open(file, constants.O_RDONLY | noFollow)
    }
    const info = await handle.stat()
    const buffer = Buffer.alloc(receipt.bytes.length)
    let offset = 0
    if (info.isFile() && info.size === buffer.length) {
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
    }
    if (offset !== buffer.length || sha(buffer) !== receipt.digest) {
      throw new DocumentError('Ya existe un archivo diferente o la copia quedó incompleta. Revisa la carpeta de justificantes.')
    }
    const actual = await lstat(file)
    if (actual.dev !== info.dev || actual.ino !== info.ino || await realpath(folder) !== folder) {
      throw new DocumentError(invalidFolder)
    }
  } catch (error) {
    if (created) {
      try {
        const actual = await lstat(file)
        if (actual.dev === created.dev && actual.ino === created.ino && await realpath(folder) === folder) await unlink(file)
      } catch { /* The folder or the temporary file is no longer available. */ }
    }
    throw error
  } finally { await handle?.close() }
}
