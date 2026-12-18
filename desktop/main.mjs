import { createLocalServer } from './local-server.mjs'
import * as electronMain from 'electron/main'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MongoMemoryServer } from 'mongodb-memory-server-core'

const { app, BrowserWindow, dialog, Menu, shell } = electronMain
const isMac = process.platform === 'darwin'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const macConfig = isMac && JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).config
const appVersion = isMac ? macConfig.macVersion : app.getVersion()

const FRONTEND_PORT = 5174
const BACKEND_PORT = 3001
const MONGO_PORT = 27027
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`
const API_HEALTH_URL = `http://127.0.0.1:${BACKEND_PORT}/health`
const API_ORIGIN = new URL(API_HEALTH_URL).origin
const ROOT_DIR = path.resolve(__dirname, '..')
const APP_DISPLAY_NAME = 'Facturamas'
const APP_WEBSITE_URL = 'https://facturamas.es/'
const APP_LICENSE = 'MIT'
const VERSION_STATE_FILENAME = 'installed-version.json'
const DATA_BACKUP_DIRNAME = 'upgrade-backups'
const DATA_DIR_NAMES = ['mongo-data', 'pdfs', 'logos']
const MAX_UPGRADE_BACKUPS = 5

let mainWindow = null
let macWindow = null
let macBackups
let macServices = Promise.resolve()
let staticServer = null
let backendProcess = null
let macInstance
let macToken
let mongoServer = null
let quitting = false

app.setName(APP_DISPLAY_NAME)

function getAppRootDir() {
  return app.isPackaged ? app.getAppPath() : __dirname
}

function getFrontendDistDir() {
  return path.join(getAppRootDir(), 'frontend-dist')
}

function getBackendExecutable() {
  const executableName = process.platform === 'win32' ? 'facturamas-backend.exe' : 'facturamas-backend'
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked', 'bin', executableName)
  }

  return path.join(getAppRootDir(), 'bin', executableName)
}

function getAppIconPath() {
  return path.join(getAppRootDir(), 'assets', 'app.png')
}

function sanitizeVersion(value) {
  return String(value || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '-')
}

function getVersionStatePath(userDataDir) {
  return path.join(userDataDir, VERSION_STATE_FILENAME)
}

function readInstalledVersion(userDataDir) {
  try {
    const statePath = getVersionStatePath(userDataDir)
    if (!fs.existsSync(statePath)) {
      return ''
    }

    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    return typeof state.version === 'string' ? state.version : ''
  } catch (error) {
    console.warn('No se pudo leer la version instalada anterior:', error)
    return ''
  }
}

function writeInstalledVersion(userDataDir) {
  const state = {
    version: appVersion,
    updatedAt: new Date().toISOString(),
  }

  fs.writeFileSync(getVersionStatePath(userDataDir), `${JSON.stringify(state, null, 2)}\n`)
}

function hasExistingUserData(userDataDir) {
  return DATA_DIR_NAMES.some((dirName) => {
    const sourcePath = path.join(userDataDir, dirName)
    return fs.existsSync(sourcePath) && fs.readdirSync(sourcePath).length > 0
  })
}

function cleanupOldUpgradeBackups(backupsRoot) {
  if (!fs.existsSync(backupsRoot)) {
    return
  }

  const backups = fs.readdirSync(backupsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T.*-from-.+-to-.+$/.test(entry.name)
      && fs.existsSync(path.join(backupsRoot, entry.name, 'backup-info.json')))
    .map((entry) => {
      const fullPath = path.join(backupsRoot, entry.name)
      return {
        name: entry.name,
        path: fullPath,
        createdAt: fs.statSync(fullPath).mtimeMs,
      }
    })
    .sort((left, right) => right.createdAt - left.createdAt)

  backups.slice(MAX_UPGRADE_BACKUPS).forEach((backup) => {
    fs.rmSync(backup.path, { recursive: true, force: true })
  })
}

function createUpgradeBackupIfNeeded(userDataDir) {
  const currentVersion = appVersion
  const previousVersion = readInstalledVersion(userDataDir)

  if (previousVersion === currentVersion || !hasExistingUserData(userDataDir)) {
    return
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const fromVersion = sanitizeVersion(previousVersion || 'unknown')
  const toVersion = sanitizeVersion(currentVersion)
  const backupsRoot = path.join(userDataDir, DATA_BACKUP_DIRNAME)
  const backupDir = path.join(backupsRoot, `${timestamp}-from-${fromVersion}-to-${toVersion}`)

  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })

  DATA_DIR_NAMES.forEach((dirName) => {
    const sourcePath = path.join(userDataDir, dirName)
    if (!fs.existsSync(sourcePath)) {
      return
    }

    fs.cpSync(sourcePath, path.join(backupDir, dirName), {
      recursive: true,
      force: true,
      errorOnExist: false,
    })
  })

  fs.writeFileSync(
    path.join(backupDir, 'backup-info.json'),
    `${JSON.stringify({
      appName: APP_DISPLAY_NAME,
      fromVersion: previousVersion || null,
      toVersion: currentVersion,
      createdAt: new Date().toISOString(),
      userDataDir,
    }, null, 2)}\n`
  )

  cleanupOldUpgradeBackups(backupsRoot)
}

function requestOk(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (response) => {
      response.resume()
      if (isMac) {
        const ours = url !== API_HEALTH_URL || response.headers['x-facturamas-instance'] === macInstance
        resolve(ours && response.statusCode === 200)
        return
      }
      resolve(response.statusCode && response.statusCode >= 200 && response.statusCode < 500)
    })

    req.on('error', () => resolve(false))
    req.setTimeout(1500, () => {
      req.destroy()
      resolve(false)
    })
  })
}

async function waitForServices(timeoutMs = 120000, current = () => true) {
  const startedAt = Date.now()

  while (Date.now() - startedAt < timeoutMs) {
    if (!current() || (isMac && !backendProcess)) return false
    const [frontendReady, backendReady] = await Promise.all([
      requestOk(FRONTEND_URL),
      requestOk(API_HEALTH_URL),
    ])

    if (frontendReady && backendReady && (!isMac || backendProcess?.exitCode === null)) {
      return true
    }

    await new Promise((resolve) => setTimeout(resolve, isMac ? 200 : 1500))
  }

  return false
}

function ensureFrontendBuildExists() {
  if (!fs.existsSync(path.join(getFrontendDistDir(), 'index.html'))) {
    throw new Error('No existe desktop/frontend-dist. Ejecuta `npm run build:frontend` dentro de desktop.')
  }
}

function startStaticServer() {
  if (staticServer) {
    return staticServer
  }

  ensureFrontendBuildExists()

  const server = createLocalServer(getFrontendDistDir(), FRONTEND_URL, API_ORIGIN)
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(FRONTEND_PORT, '127.0.0.1', () => {
      server.off('error', reject)
      staticServer = server
      resolve(server)
    })
  })
}

async function startMongo(userDataDir) {
  if (mongoServer) {
    return mongoServer
  }

  const mongoDataDir = path.join(userDataDir, 'mongo-data')
  fs.mkdirSync(mongoDataDir, { recursive: true, mode: 0o700 })

  let binary
  if (isMac && app.isPackaged) {
    const systemBinary = path.join(path.dirname(getBackendExecutable()), 'mongodb', 'mongod')
    fs.accessSync(systemBinary, fs.constants.X_OK)
    // The library prioritizes environment settings over binary.systemBinary.
    process.env.MONGOMS_SYSTEM_BINARY = systemBinary
    process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false'
    binary = { systemBinary, version: macConfig.macMongoVersion }
  }

  mongoServer = await MongoMemoryServer.create({
    binary,
    instance: {
      port: MONGO_PORT,
      portGeneration: false,
      dbName: 'facturamas',
      dbPath: mongoDataDir,
      ip: '127.0.0.1',
    },
  })

  return mongoServer
}

function startBackend(userDataDir) {
  if (backendProcess) {
    return backendProcess
  }

  const pdfDir = path.join(userDataDir, 'pdfs')
  const logoDir = path.join(userDataDir, 'logos')
  fs.mkdirSync(pdfDir, { recursive: true, mode: 0o700 })
  fs.mkdirSync(logoDir, { recursive: true, mode: 0o700 })
  const binaryPath = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    process.env.PATH || '',
  ].filter(Boolean).join(path.delimiter)
  if (isMac) {
    macInstance = randomUUID()
    macToken = randomUUID()
  }
  const env = {
    ...process.env,
    PATH: binaryPath,
    MONGODB_URI: `mongodb://127.0.0.1:${MONGO_PORT}`,
    DB_NAME: 'facturamas',
    SERVER_PORT: String(BACKEND_PORT),
    SERVER_HOST: '127.0.0.1',
    PDF_OUTPUT_DIR: pdfDir,
    LOGO_STORAGE_DIR: logoDir,
    CORS_ALLOWED_ORIGINS: FRONTEND_URL,
    ...(isMac && {
      FACTURAMAS_MAC_DESKTOP: '1', FACTURAMAS_MAC_INSTANCE: macInstance, FACTURAMAS_MAC_TOKEN: macToken,
    }),
  }

  if (app.isPackaged || isMac) {
    const backendExecutable = getBackendExecutable()
    if (!fs.existsSync(backendExecutable)) {
      throw new Error(`No se ha encontrado el binario del backend en ${backendExecutable}`)
    }

    backendProcess = spawn(backendExecutable, [], {
      stdio: process.platform === 'win32' ? 'ignore' : 'inherit',
      windowsHide: true,
      env,
    })
  } else {
    backendProcess = spawn('go', ['run', 'cmd/main.go'], {
      cwd: path.join(ROOT_DIR, 'backend'),
      stdio: 'inherit',
      windowsHide: true,
      env,
    })
  }

  const child = backendProcess
  child.on('exit', () => {
    if (backendProcess !== child) return
    backendProcess = null
    if (isMac && !quitting && !child.killed && macWindow?.contents) macWindow.lock()
  })
  child.on('error', error => {
    console.error('Error al iniciar el servicio local:', error.message)
    if (backendProcess === child) backendProcess = null
  })

  return backendProcess
}

async function ensureServices(current = () => true) {
  await startStaticServer()
  if (!current()) return

  const userDataDir = app.getPath('userData')
  createUpgradeBackupIfNeeded(userDataDir)
  await startMongo(userDataDir)
  if (!current()) return
  startBackend(userDataDir)

  const ready = await waitForServices(120000, current)
  if (!current()) return
  if (!ready) {
    throw new Error('No se pudo iniciar la version desktop dentro del tiempo esperado.')
  }

  writeInstalledVersion(userDataDir)
}

async function shutdownServices() {
  if (staticServer) {
    const server = staticServer
    staticServer = null
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
  }

  if (backendProcess && !backendProcess.killed) {
    const child = backendProcess
    const stopped = isMac && new Promise(resolve => child.once('exit', resolve))
    child.kill('SIGTERM')
    if (stopped) await stopped
  }

  if (mongoServer) {
    await mongoServer.stop(isMac ? { doCleanup: false } : undefined)
    mongoServer = null
  }
}

// Never reopen MongoDB until the previous backend has drained ongoing writes.
function startMacServices(current) {
  const opening = macServices.then(() => {
    if (current() && !quitting) return ensureServices(current)
  })
  macServices = opening.catch(() => {})
  return opening
}

function stopMacServices() {
  macToken = undefined
  const stopped = macBackups?.stop()
  macServices = macServices.then(() => stopped).then(shutdownServices).catch(error => {
    console.error('Error al cerrar los servicios locales:', error.message)
    app.exit(1)
  })
}

async function showAboutDialog() {
  const result = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'info',
    title: `Acerca de ${APP_DISPLAY_NAME}`,
    message: APP_DISPLAY_NAME,
    detail: [
      `Version: ${appVersion}`,
      `Licencia: ${APP_LICENSE}`,
      '',
      'Aplicacion de escritorio open source para facturas, presupuestos, clientes y programaciones recurrentes.',
      '',
      `Web: ${APP_WEBSITE_URL}`,
    ].join('\n'),
    icon: getAppIconPath(),
    buttons: ['Abrir web', 'Cerrar'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  })

  if (result.response === 0) {
    await shell.openExternal(APP_WEBSITE_URL)
  }
}

function workspaceItem(label, accelerator, command) {
  return {
    label,
    accelerator: `CmdOrCtrl+${accelerator}`,
    click: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      const contents = isMac ? macWindow?.contents : mainWindow.webContents
      if (!contents) return
      if (contents.getURL().startsWith(`${FRONTEND_URL}/`)) {
        contents.send('facturamas:command', command)
      }
    },
  }
}

function createMenu() {
  if (isMac && !macWindow?.contents) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{
      label: APP_DISPLAY_NAME,
      submenu: [
        { label: 'Desbloquear…', click: () => macWindow?.unlock() },
        { role: 'quit', label: 'Salir' },
      ],
    }]))
    return
  }
  const template = [
    {
      label: APP_DISPLAY_NAME,
      submenu: [
        { label: `Acerca de ${APP_DISPLAY_NAME}`, click: showAboutDialog },
        { type: 'separator' },
        workspaceItem('Configuración…', ',', 'settings'),
        ...(isMac ? macWindow.menuItems : []),
        { type: 'separator' },
        { role: 'quit', label: 'Salir' },
      ],
    },
    {
      label: 'Pestaña',
      submenu: [
        workspaceItem('Nueva pestaña', 'T', 'new-tab'),
        workspaceItem('Cerrar pestaña', 'W', 'close-tab'),
        { type: 'separator' },
        workspaceItem('Pestaña anterior', 'Shift+[', 'prev-tab'),
        workspaceItem('Pestaña siguiente', 'Shift+]', 'next-tab'),
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        workspaceItem('Mostrar u ocultar barra lateral', 'B', 'toggle-sidebar'),
        workspaceItem('Buscar vista…', 'K', 'search'),
        { type: 'separator' },
        { role: 'reload', label: 'Recargar' },
        { role: 'forceReload', label: 'Forzar recarga' },
        ...(!isMac ? [{ role: 'toggleDevTools', label: 'Herramientas de desarrollo' }] : []),
        { type: 'separator' },
        { role: 'resetZoom', label: 'Zoom 100%' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
      ],
    },
    {
      label: 'Ayuda',
      submenu: [
        {
          label: `Acerca de ${APP_DISPLAY_NAME}`,
          click: showAboutDialog,
        },
        { type: 'separator' },
        ...(!isMac ? [{
          label: 'Abrir en navegador',
          click: () => shell.openExternal(FRONTEND_URL),
        }] : []),
        {
          label: 'Web de Facturamas',
          click: () => shell.openExternal(APP_WEBSITE_URL),
        },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createContextMenu(event, params) {
  const menuItems = []

  if (params.isEditable) {
    menuItems.push(
      { role: 'undo', label: 'Deshacer' },
      { role: 'redo', label: 'Rehacer' },
      { type: 'separator' },
      { role: 'cut', label: 'Cortar' },
      { role: 'copy', label: 'Copiar', enabled: params.selectionText.length > 0 },
      { role: 'paste', label: 'Pegar' },
      { role: 'selectAll', label: 'Seleccionar todo' }
    )
  } else if (params.selectionText.length > 0) {
    menuItems.push({ role: 'copy', label: 'Copiar' })
  }

  if (menuItems.length === 0) {
    return
  }

  const menu = Menu.buildFromTemplate(menuItems)
  menu.popup({ window: mainWindow })
}

function isInvoicePDF(target) {
  return target.origin === API_ORIGIN && /^\/api\/invoices\/[a-f0-9]{24}\/pdf$/i.test(target.pathname)
}

function configureWorkspace(contents) {
  if (isMac) {
    macBackups.attach(contents, mainWindow)
    // Chromium adds the credential after the renderer has built its request.
    // The preview may fetch its own PDF, never arbitrary API routes.
    contents.session.webRequest.onBeforeSendHeaders({ urls: [API_ORIGIN + '/api/*'] }, (details, callback) => {
      const target = new URL(details.url)
      const workspace = details.webContentsId === contents.id && !contents.isDestroyed()
      const preview = details.webContents && BrowserWindow.fromWebContents(details.webContents)
      const allowedPreview = preview && preview.getParentWindow() === mainWindow &&
        details.method === 'GET' && isInvoicePDF(target)
      if (!macToken || target.origin !== API_ORIGIN || (!workspace && !allowedPreview)) {
        callback({ cancel: true })
        return
      }
      callback({ requestHeaders: { ...details.requestHeaders, 'X-Facturamas-Token': macToken } })
    })
  }
  contents.on('will-navigate', (event, url) => {
    if (!URL.canParse(url) || new URL(url).origin !== FRONTEND_URL) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (!URL.canParse(url) || (isMac && macWindow?.contents !== contents)) return { action: 'deny' }
    const target = new URL(url)
    if (isInvoicePDF(target)) {
      if (isMac) macWindow.openPDF(url)
      else void shell.openExternal(url)
    } else if (target.protocol === 'https:' && !target.username && !target.password) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  contents.on('context-menu', createContextMenu)
}

async function createWindow() {
  const options = {
    width: 1440,
    height: 960,
    minWidth: 390,
    minHeight: 720,
    backgroundColor: '#1e1e1e',
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 14, y: 15 },
    }),
    title: APP_DISPLAY_NAME,
    icon: getAppIconPath(),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  }

  try {
    if (isMac) {
      const { createMacWindow } = await import('./mac/window.mjs')
      const { createMacBackups } = await import('./mac/backups.mjs')
      if (mainWindow && !mainWindow.isDestroyed()) return
      macBackups ??= createMacBackups({
        origin: FRONTEND_URL, api: API_HEALTH_URL,
        instance: () => macInstance, token: () => macToken, current: () => macWindow?.contents,
      })
      macWindow = createMacWindow({ options, url: FRONTEND_URL, start: startMacServices,
        stop: stopMacServices, menu: createMenu, configure: configureWorkspace, onUnlock: macBackups.start })
      mainWindow = macWindow.win
      mainWindow.once('closed', () => {
        mainWindow = null
        macWindow = null
        createMenu()
      })
      createMenu()
      await macWindow.show()
      return
    }
    createMenu()
    mainWindow = new BrowserWindow(options)
    configureWorkspace(mainWindow.webContents)
    await ensureServices()
    await mainWindow.loadURL(FRONTEND_URL)
  } catch (error) {
    dialog.showErrorBox(
      'No se pudo abrir Facturamas',
      `${error.message}\n\nRevisa que los servicios locales puedan iniciarse y vuelve a intentarlo.`
    )
    app.quit()
  }
}

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(createWindow)
} else {
  app.quit()
}

async function activate() {
  if (quitting) return
  if (BrowserWindow.getAllWindows().length === 0) {
    await createWindow()
  } else if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
}
app.on('activate', activate)
app.on('second-instance', activate)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', async (event) => {
  if (quitting) {
    if (isMac) event.preventDefault()
    return
  }

  quitting = true
  event.preventDefault()

  if (isMac) {
    macWindow?.lock()
    await macServices
  } else {
    await shutdownServices()
  }
  app.exit(0)
})
