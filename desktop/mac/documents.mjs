import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { cloudDrive, isiCloudDrive } from './icloud.mjs'
import { DocumentError, documentFolder, loadReceipt, writableFolder, writeReceipt } from './document-files.mjs'

const validId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const validDestination = value => value === 'local' || value === 'icloud'
const chooseAgain = 'Vuelve a elegir la carpeta para autorizar el acceso.'
const cloudOffline = 'iCloud Drive no está disponible. Comprueba la conexión o elige disco local en Gestión de datos.'
const locked = 'Desbloquea Facturamas para acceder a los justificantes.'
const defaultConfig = { destination: 'local', revision: 0 }

function store(file, config) {
  const temp = file + '.' + randomUUID()
  try {
    fs.writeFileSync(temp, JSON.stringify(config), { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(temp, file)
  } catch {
    try { fs.unlinkSync(temp) } catch { /* No temporary file */ }
    throw new DocumentError('No se pudo guardar la ubicación de los justificantes.')
  }
}

function read(file) {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 256 * 1024) throw Error()
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!validDestination(value.destination) || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
        (value.root !== undefined && (typeof value.root !== 'string' || !path.isAbsolute(value.root) ||
          path.normalize(value.root) !== value.root))) throw Error()
    return value
  } catch (error) {
    if (error.code === 'ENOENT') return defaultConfig
    throw new DocumentError('No se pudo leer la ubicación de los justificantes de este perfil.')
  }
}

export function createDocuments({ app, dialog, shell, origin, api, current, token, instance,
  mas = process.mas === true, probe = isiCloudDrive }) {
  const data = app.getPath('userData')
  const home = app.getPath('home').replace(/\/Library\/Containers\/[^/]+\/Data\/?$/, '')
  const cloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  const drive = cloudDrive(cloud, probe)
  const pending = new Map()
  const choices = new Map()
  let session

  function location(id, config) {
    const remote = config.destination === 'icloud'
    const root = config.root ?? (remote ? cloud : data)
    const parts = config.root ? [] : [remote ? 'Facturamas' : 'Documentos', 'Gastos']
    parts.push('Perfil-' + id)
    return { root, parts, folder: path.join(root, ...parts) }
  }

  function display(id, config) {
    const { folder } = location(id, config)
    if (config.destination === 'icloud') return path.join('iCloud Drive', path.relative(cloud, folder))
    return folder
  }

  async function withRoot(id, config, authorize, operation) {
    const { root, parts } = location(id, config)
    const remote = config.destination === 'icloud'
    if (remote !== (root === cloud || root.startsWith(cloud + path.sep))) {
      throw new DocumentError(remote ? 'Elige una carpeta dentro de iCloud Drive.' : 'Para usar esa carpeta selecciona iCloud Drive.')
    }
    let release
    try {
      if (mas && (config.root || remote)) {
        if (!config.root || typeof config.bookmark !== 'string' || !config.bookmark) throw new DocumentError(chooseAgain)
        try { release = app.startAccessingSecurityScopedResource(config.bookmark) } catch { /* Revoked */ }
        if (typeof release !== 'function') throw new DocumentError(chooseAgain)
      } else if (remote && !await drive.check()) throw new DocumentError(cloudOffline)
      authorize()
      await writableFolder(root)
      authorize()
      return await operation(root, parts)
    } finally { release?.() }
  }

  async function view(id, config, authorize) {
    let available = false
    if (!mas) available = await drive.check()
    else if (config.destination === 'icloud') {
      try { available = await withRoot(id, config, authorize, () => true) } catch { /* Needs a new grant */ }
    }
    authorize()
    return {
      destination: config.destination, revision: config.revision, custom: !!config.root,
      folder: display(id, config), cloudAvailable: available, requiresSelection: mas,
      defaultFolders: { local: display(id, defaultConfig), icloud: display(id, { destination: 'icloud' }) },
    }
  }

  async function choose(win, id, destination, authorize) {
    if (!validDestination(destination)) throw new DocumentError(chooseAgain)
    const remote = destination === 'icloud'
    if (remote && !mas && !await drive.check()) throw new DocumentError(cloudOffline)
    authorize()
    const result = await dialog.showOpenDialog(win, {
      title: 'Carpeta para los justificantes de gastos',
      message: remote ? 'Selecciona una carpeta en iCloud Drive.' : 'Selecciona una carpeta del disco local.',
      properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Elegir carpeta',
      ...(mas ? { securityScopedBookmarks: true } : { defaultPath: remote ? cloud : home }),
    })
    authorize()
    if (result.canceled) return null
    const root = result.filePaths[0]
    if (!root || !path.isAbsolute(root) || path.normalize(root) !== root) throw new DocumentError(chooseAgain)
    const choice = { destination, root, ...(mas && { bookmark: result.bookmarks?.[0] }) }
    await withRoot(id, choice, authorize, () => {})
    authorize()
    const selection = randomUUID()
    choices.set(id, { selection, choice })
    return { selection, folder: display(id, choice) }
  }

  function attach(contents, win) {
    contents.ipc.handle('documents:expenses', async (event, action, id, input) => {
      const active = session
      function authorize() {
        if (!active || active.signal.aborted || current() !== contents || contents.isDestroyed() ||
            event.senderFrame !== contents.mainFrame || new URL(contents.getURL()).origin !== origin ||
            !validId(id) || !token() || !instance()) throw new DocumentError(locked)
      }

      async function run() {
        const file = path.join(data, 'expense-documents-' + id + '.json')
        const saved = read(file)
        if (action === 'get') return view(id, saved, authorize)
        if (action === 'choose') return choose(win, id, input, authorize)
        if (action === 'save') {
          if (!validDestination(input?.destination) || input.revision !== saved.revision) {
            throw new DocumentError('La ubicación ha cambiado. Actualiza la configuración antes de guardar.')
          }
          let next = { destination: input.destination, revision: saved.revision + 1 }
          if (input.selection !== undefined) {
            const selected = choices.get(id)
            if (!selected || selected.selection !== input.selection || selected.choice.destination !== input.destination) {
              throw new DocumentError(chooseAgain)
            }
            next = { ...next, ...selected.choice }
          }
          await withRoot(id, next, authorize, documentFolder)
          authorize()
          store(file, next)
          choices.delete(id)
          return view(id, next, authorize)
        }
        if (action === 'reveal') {
          return withRoot(id, saved, authorize, async (root, parts) => {
            const folder = await documentFolder(root, parts)
            authorize()
            if (await shell.openPath(folder)) throw new DocumentError('No se pudo abrir la carpeta en Finder.')
          })
        }
        if (action !== 'copy' || !validId(input)) throw new DocumentError('Selecciona un gasto válido.')
        const receipt = await loadReceipt({ api, token: token(), instance: instance(), profileId: id,
          expenseId: input, signal: active.signal })
        authorize()
        await withRoot(id, saved, authorize, async (root, parts) => {
          const folder = await documentFolder(root, parts)
          await writeReceipt(folder, receipt, authorize)
        })
        authorize()
        await receipt.confirm()
      }

      const exclusive = action === 'save' || action === 'copy'
      let job
      try {
        authorize()
        if (exclusive && pending.has(id)) throw new DocumentError('Ya se está guardando un archivo de este perfil. Vuelve a intentarlo.')
        job = run()
        if (exclusive) pending.set(id, job)
        return { ok: true, value: await job }
      } catch (error) {
        const message = error instanceof DocumentError ? error.message : active?.signal.aborted ? locked :
          error.code === 'ENOSPC' ? 'No queda espacio para el justificante.' :
            'No se pudo acceder al justificante. Revisa la carpeta y los permisos en Gestión de datos.'
        return { ok: false, error: message }
      } finally {
        if (exclusive && job && pending.get(id) === job) pending.delete(id)
      }
    })
  }
  return {
    attach,
    start() { session = new AbortController() },
    stop() {
      session?.abort()
      choices.clear()
      return Promise.allSettled([...pending.values()])
    },
  }
}
