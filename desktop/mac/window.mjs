import { BrowserWindow, WebContentsView, app, dialog, powerMonitor, safeStorage, systemPreferences } from 'electron/main'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccess } from './access.mjs'
import { createSecurity, intervals, securityMessage, SecurityError } from './security.mjs'

const dir = path.dirname(fileURLToPath(import.meta.url))
const automaticStartup = Symbol('automatic startup')

export function createMacWindow({ options, url, start, stop, menu, configure, onUnlock }) {
  const security = createSecurity({ directory: app.getPath('userData'), storage: safeStorage, system: systemPreferences })
  let policy = security.view()
  let message
  let epoch = 0
  let shuttingDown = false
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

  function present(state) {
    screen.send('lock:state', state, systemPreferences.canPromptTouchID(), {
      method: policy.method, retryAfter: security.retryAfter(),
      message: state === 'cancelled' ? message : state === 'locked' ? security.warning : undefined,
    })
  }

  function update(state) {
    epoch++
    if (closed || !ready) return
    if (state === 'open') {
      resize()
      win.contentView.addChildView(workspace)
      workspace.webContents.focus()
      onUnlock()
    } else {
      if (workspace && win.contentView.children.includes(workspace)) {
        win.contentView.removeChildView(workspace)
        if (!workspace.webContents.isDestroyed()) workspace.webContents.send('security:locked')
      }
      screen.focus()
      present(state)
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

  function available() {
    return ready && !closed && !shuttingDown && !screenLocked && !sleeping && !inactive
  }

  async function changePolicy(input, current) {
    const saved = await security.save(input, current)
    policy = saved
    access.configure(policy)
    if (current()) {
      workspace.webContents.send('security:changed', saved)
      menu()
    }
    return saved
  }

  function attachSecurity(contents) {
    contents.ipc.handle('security:settings', async (event, action, input) => {
      const session = epoch
      const current = () => session === epoch && available() && access.active() &&
        workspace?.webContents === contents && !contents.isDestroyed() &&
        event.senderFrame === contents.mainFrame && new URL(contents.getURL()).origin === new URL(url).origin
      try {
        if (!current()) throw new SecurityError('Desbloquea Facturamas para cambiar la seguridad.')
        if (action === 'get') return { ok: true, value: security.view() }
        if (action === 'save') return { ok: true, value: await changePolicy(input, current) }
        if (action === 'lock') {
          access.lock()
          return { ok: true }
        }
        throw new SecurityError('Opción de seguridad desconocida.')
      } catch (error) {
        return { ok: false, error: securityMessage(error) }
      }
    })
  }

  async function selectTimeout(minutes) {
    const session = epoch
    const current = () => session === epoch && available() && access.active()
    const autoLock = minutes !== 0
    if (!current() || (autoLock === policy.autoLock && (!autoLock || minutes === policy.minutes))) return
    try {
      await changePolicy({ ...policy, autoLock, minutes: minutes || policy.minutes }, current)
    } catch (error) {
      if (!current()) return
      menu()
      await dialog.showMessageBox(win, { type: 'warning', message: securityMessage(error) })
    }
  }

  const access = createAccess({
    minutes: policy.minutes, autoLock: policy.autoLock,
    async authenticate(request, current) {
      // The one-shot startup grant cannot be sent through IPC.
      if (request === automaticStartup) return
      try { await security.authenticate(request, current) }
      catch (error) {
        if (current()) message = securityMessage(error)
        throw error
      }
    },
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
        attachSecurity(contents)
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

  function unlock(request) {
    if (!available() || win.isMinimized() || access.state === 'open') return
    if (request === undefined && policy.method !== 'macos') {
      screen.focus()
      present(access.state)
      return
    }
    void access.unlock(request ?? { action: 'macos' })
  }

  function returned() {
    if (!available()) return
    if (access.state === 'open') access.active()
    else if (win.isFocused() && access.state === 'locked') unlock()
  }

  function interrupted() {
    epoch++
    if (policy.onSystemLock || access.state !== 'open') access.lock()
  }

  function shutdown() {
    if (shuttingDown) return
    shuttingDown = true
    if (access.active()) security.finishUnlocked()
    access.lock()
  }

  const events = {
    'lock-screen': () => { screenLocked = true; interrupted() },
    'unlock-screen': () => { screenLocked = false; returned() },
    'user-did-resign-active': () => { inactive = true; access.lock() },
    'user-did-become-active': () => { inactive = false; returned() },
    suspend: () => { sleeping = true; interrupted() },
    resume: () => { sleeping = false; returned() },
  }
  for (const [name, handler] of Object.entries(events)) powerMonitor.on(name, handler)
  screen.setWindowOpenHandler(() => ({ action: 'deny' }))
  screen.on('will-navigate', event => event.preventDefault())
  screen.ipc.on('lock:request', (event, request) => {
    if (event.senderFrame !== screen.mainFrame || access.state === 'open') return
    if (!available() || win.isMinimized()) {
      if (!closed && ready) present(access.state)
      return
    }
    unlock(request)
  })
  win.on('resize', resize)
  win.on('focus', returned)
  win.on('closed', () => {
    closed = true
    for (const [name, handler] of Object.entries(events)) powerMonitor.off(name, handler)
    shutdown()
    if (workspace && !workspace.webContents.isDestroyed()) workspace.webContents.close()
  })

  return {
    win, unlock, shutdown,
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
    get unlockedContents() { return available() && access.active() ? workspace?.webContents : null },
    get menuItems() {
      return [
        { label: 'Bloquear Facturamas', accelerator: 'Cmd+Ctrl+L', click: access.lock },
        { label: 'Bloquear tras inactividad', submenu: [0, ...intervals].map(value => ({
          label: value === 0 ? 'Desactivado' : value === 1 ? '1 minuto' : value + ' minutos',
          type: 'radio', checked: (policy.autoLock ? policy.minutes : 0) === value,
          click: () => selectTimeout(value),
        })) },
      ]
    },
    async show() {
      await win.loadFile(path.join(dir, 'lock.html'))
      if (closed) return
      win.show()
      ready = true
      update(access.state)
      if (available() && security.consumeStartup()) unlock(automaticStartup)
      else unlock()
    },
    lock: access.lock,
  }
}
