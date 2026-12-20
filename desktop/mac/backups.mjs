import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { createBackupScheduler } from './backup-scheduler.mjs'
import { cloudDrive, scopedCloudDrive } from './icloud.mjs'

export function createMacBackups({ app, dialog, mas = process.mas === true, origin, api, instance, token, current }) {
  const home = app.getPath('home')
  const root = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  const drive = mas ? scopedCloudDrive(home, bookmark => app.startAccessingSecurityScopedResource(bookmark)) : cloudDrive(root)
  let session
  let scheduler
  let available = false
  let checkedAt = 0

  async function check(force) {
    if (force || Date.now() - checkedAt > 60_000) {
      available = await drive.check()
      checkedAt = Date.now()
    }
    return available
  }

  function start() {
    checkedAt = 0
    session = new AbortController()
    try {
      scheduler ??= createBackupScheduler({
        file: path.join(app.getPath('userData'), 'backup-schedules.json'),
        writeBackup: (profileId, folder, bookmark) => drive.writeBackup({
          api, instance: instance(), token: token(), profileId, folder, signal: session.signal,
        }, bookmark),
      })
      void scheduler.start().catch(error => console.error('Error en las copias programadas:', error.message))
    } catch (error) {
      console.error('No se pudo iniciar la programación de copias:', error.message)
    }
  }

  function stop() {
    session?.abort()
    return scheduler?.stop()
  }

  function attach(contents, win) {
    const chosen = new Map()
    contents.ipc.handle('backups:icloud', async (event, action, id, config, selection) => {
      const active = session
      function authorize() {
        if (!active || active.signal.aborted || current() !== contents || event.senderFrame !== contents.mainFrame ||
            new URL(contents.getURL()).origin !== origin || typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) {
          throw Error('Desbloquea Facturamas para acceder a las copias.')
        }
        if (!scheduler) throw Error('No se pudo leer la programación de copias en este Mac.')
      }
      try {
        authorize()
        if (action === 'choose') {
          if (!mas && !await check(true)) throw Error('iCloud Drive no está disponible.')
          authorize()
          const { canceled, filePaths, bookmarks } = await dialog.showOpenDialog(win, {
            title: 'Carpeta para las copias de Facturamas',
            ...(mas ? { securityScopedBookmarks: true, message: 'Selecciona una carpeta en iCloud Drive.' } : { defaultPath: root }),
            properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Elegir carpeta',
          })
          authorize()
          if (canceled) return { folder: null }
          const folder = await drive.relativeFolder(filePaths[0])
          const bookmark = bookmarks?.[0]
          if (mas && !await drive.check(folder, bookmark)) throw Error('No se pudo autorizar la carpeta de iCloud Drive.')
          authorize()
          // A short-lived ID distinguishes selecting the same folder again
          // from editing the schedule in another tab. Keep bookmarks local.
          const key = mas ? randomUUID() : undefined
          chosen.set(id, { folder, bookmark, key, session: active })
          return mas ? { folder, selection: key } : { folder }
        }
        if (!['get', 'refresh', 'save', 'run'].includes(action)) throw Error('Acción no válida.')
        const saved = scheduler.get(id)
        const folder = action === 'save' ? config.folder : saved.folder
        let bookmark = scheduler.bookmarkFor(id)
        if (action === 'save') {
          const choice = chosen.get(id)
          if (mas && selection !== undefined) {
            if (!choice || choice.session !== active || choice.key !== selection || choice.folder !== folder) {
              throw Error('Vuelve a elegir la carpeta de iCloud Drive.')
            }
            bookmark = choice.bookmark
          } else if (folder !== saved.folder && (mas || !['Facturamas', choice?.folder].includes(folder))) {
            throw Error('Vuelve a elegir la carpeta de iCloud Drive.')
          }
        }
        const online = mas ? await drive.check(folder, bookmark) : await check(action !== 'get')
        authorize()
        if (action === 'save') {
          if (config.enabled && !online) throw Error('Comprueba que iCloud Drive esté disponible antes de activar las copias.')
          scheduler.save(id, config, bookmark)
          chosen.delete(id)
        } else if (action === 'run') {
          if (!online) throw Error('iCloud Drive no está disponible.')
          await scheduler.runNow(id)
          authorize()
        }
        return { state: scheduler.get(id), available: online }
      } catch (error) {
        return { error: error.message }
      }
    })
  }
  return { start, stop, attach }
}
