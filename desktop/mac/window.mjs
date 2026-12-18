import { BrowserWindow, WebContentsView, app, dialog, powerMonitor, systemPreferences } from 'electron/main'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccess } from './access.mjs'

const dir = path.dirname(fileURLToPath(import.meta.url))
const intervals = [1, 5, 15, 30]

function readMinutes(file) {
  try {
    const value = Number(fs.readFileSync(file, 'utf8'))
    if (intervals.includes(value)) return value
  } catch { /* First launch */ }
  return 5
}

export function createMacWindow({ options, url, start, stop, menu, configure, onUnlock }) {
  const preference = path.join(app.getPath('userData'), 'lock-minutes')
  const win = new BrowserWindow({
    ...options,
    show: false,
    webPreferences: {
      partition: 'facturamas-lock',
      preload: path.join(dir, 'lock.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
    },
  })
  const screen = win.webContents
  const previews = new Set()
  let workspace
  let ready = false
  let closed = false
  let screenLocked = false
  let sleeping = false
  let inactive = false

  function resize() {
    if (!workspace || closed) return
    const [width, height] = win.getContentSize()
    workspace.setBounds({ x: 0, y: 0, width, height })
  }

  function update(state) {
    if (closed || !ready) return
    if (state === 'open') {
      resize()
      win.contentView.addChildView(workspace)
      workspace.webContents.focus()
      onUnlock()
    } else {
      if (workspace && win.contentView.children.includes(workspace)) {
        win.contentView.removeChildView(workspace)
      }
      screen.focus()
      screen.send('lock:state', state, systemPreferences.canPromptTouchID())
    }
    menu()
  }

  function watchInput(contents) {
    const input = event => {
      if (!access.activity()) event.preventDefault()
    }
    contents.on('before-input-event', input)
    contents.on('before-mouse-event', input)
  }

  const access = createAccess({
    minutes: readMinutes(preference),
    // Electron 42 uses macOS user presence. The OS handles Touch ID and
    // password fallback. A missing sensor or cancelled dialog never grants access.
    authenticate: () => systemPreferences.promptTouchID('acceder al almacenamiento local de Facturamas'),
    changed: update,
    close() {
      try {
        for (const preview of previews) if (!preview.isDestroyed()) preview.destroy()
      } finally { stop() }
    },
    async open(current) {
      await start(current)
      if (!current() || workspace) return
      const view = new WebContentsView({
        webPreferences: { ...options.webPreferences, sandbox: true, devTools: false },
      })
      const contents = view.webContents
      function lostWorkspace() {
        if (closed || workspace !== view) return
        // Never reattach a dead renderer after an unlock. The next successful
        // authentication recreates the workspace with a fresh service session.
        access.lock()
        workspace = undefined
        if (!contents.isDestroyed()) contents.close()
      }
      try {
        view.setBackgroundColor(options.backgroundColor)
        configure(contents)
        contents.once('render-process-gone', lostWorkspace)
        contents.once('destroyed', lostWorkspace)
        watchInput(contents)
        await contents.loadURL(url)
        if (contents.isDestroyed() || contents.isCrashed()) throw Error('Se cerró la vista de Facturamas.')
        if (current()) workspace = view
      } finally {
        if (workspace !== view && !contents.isDestroyed()) contents.close()
      }
    },
  })

  function unlock() {
    if (ready && !closed && !screenLocked && !sleeping && !inactive && !win.isMinimized()) {
      void access.unlock()
    }
  }
  function returned() {
    if (!closed && win.isFocused() && access.state === 'locked') unlock()
  }
  const events = {
    'lock-screen': () => { screenLocked = true; access.lock() },
    'unlock-screen': () => { screenLocked = false; returned() },
    'user-did-resign-active': () => { inactive = true; access.lock() },
    'user-did-become-active': () => { inactive = false; returned() },
    suspend: () => { sleeping = true; access.lock() },
    resume: () => { sleeping = false; returned() },
  }
  for (const [name, handler] of Object.entries(events)) powerMonitor.on(name, handler)
  screen.setWindowOpenHandler(() => ({ action: 'deny' }))
  screen.on('will-navigate', event => event.preventDefault())
  screen.ipc.on('lock:request', event => {
    if (event.senderFrame === screen.mainFrame) unlock()
  })
  win.on('resize', resize)
  win.on('focus', returned)
  win.on('closed', () => {
    closed = true
    for (const [name, handler] of Object.entries(events)) powerMonitor.off(name, handler)
    access.lock()
    if (workspace && !workspace.webContents.isDestroyed()) workspace.webContents.close()
  })

  return {
    win, unlock,
    openPDF(pdfUrl) {
      if (!access.activity()) return
      const preview = new BrowserWindow({
        parent: win, width: 900, height: 900,
        webPreferences: { sandbox: true, devTools: false },
      })
      previews.add(preview)
      preview.on('closed', () => previews.delete(preview))
      watchInput(preview.webContents)
      preview.webContents.on('will-navigate', event => event.preventDefault())
      preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      preview.loadURL(pdfUrl).catch(() => { if (!preview.isDestroyed()) preview.close() })
    },
    get contents() { return access.state === 'open' ? workspace.webContents : null },
    get menuItems() {
      return [
        { label: 'Bloquear Facturamas', accelerator: 'Cmd+Ctrl+L', click: access.lock },
        { label: 'Bloquear tras inactividad', submenu: intervals.map(value => ({
          label: value === 1 ? '1 minuto' : value + ' minutos',
          type: 'radio', checked: access.minutes === value,
          click: () => {
            access.setMinutes(value)
            try {
              fs.writeFileSync(preference, String(value), { mode: 0o600 })
            } catch {
              dialog.showErrorBox('No se pudo guardar el tiempo de bloqueo',
                'Se usará el nuevo intervalo durante esta sesión. Comprueba el espacio disponible y los permisos de escritura.')
            }
          },
        })) },
      ]
    },
    async show() {
      await win.loadFile(path.join(dir, 'lock.html'))
      if (closed) return
      ready = true
      update(access.state)
      win.show()
      unlock()
    },
    lock: access.lock,
  }
}
