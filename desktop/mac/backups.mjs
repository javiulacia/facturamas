import { app, dialog } from 'electron/main'
import path from 'node:path'
import { createBackupScheduler } from './backup-scheduler.mjs'
import { cloudDrive } from './icloud.mjs'

export function createMacBackups({ origin, api, instance, token, current }) {
  const root = path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  const drive = cloudDrive(root)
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
        writeBackup: (profileId, folder) => drive.writeBackup({
          api, instance: instance(), token: token(), profileId, folder, signal: session.signal,
        }),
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
    contents.ipc.handle('backups:icloud', async (event, action, id, config) => {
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
          if (!await check(true)) throw Error('iCloud Drive no está disponible.')
          authorize()
          const { canceled, filePaths } = await dialog.showOpenDialog(win, {
            title: 'Carpeta para las copias de Facturamas', defaultPath: root,
            properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Elegir carpeta',
          })
          if (canceled) return { folder: null }
          const folder = await drive.relativeFolder(filePaths[0])
          authorize()
          chosen.set(id, folder)
          return { folder }
        }
        if (!['get', 'refresh', 'save', 'run'].includes(action)) throw Error('Acción no válida.')
        const online = await check(action !== 'get')
        authorize()
        if (action === 'save') {
          if (config.enabled && !online) throw Error('Comprueba que iCloud Drive esté disponible antes de activar las copias.')
          if (!['Facturamas', scheduler.get(id).folder, chosen.get(id)].includes(config.folder)) {
            throw Error('Vuelve a elegir la carpeta de iCloud Drive.')
          }
          scheduler.save(id, config)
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
