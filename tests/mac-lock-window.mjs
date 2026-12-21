import { app, BrowserWindow, powerMonitor, safeStorage, session, systemPreferences } from 'electron/main'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createMacWindow } from '../desktop/mac/window.mjs'

const sandbox = mkdtempSync(join(tmpdir(), 'facturamas-lock-test-'))
app.setPath('userData', sandbox)
app.setPath('sessionData', sandbox)
app.once('quit', () => rmSync(sandbox, { recursive: true, force: true }))

// In-process test stubs only. No Touch ID dialog, Keychain, database or API.
let prompts = 0
let cancelNext = false
Object.defineProperties(systemPreferences, {
  canPromptTouchID: { value: () => true },
  promptTouchID: { value: async () => {
    prompts++
    if (cancelNext) {
      cancelNext = false
      throw Error('Cancelled')
    }
  } },
})
Object.defineProperties(safeStorage, {
  isEncryptionAvailable: { value: () => true },
  encryptString: { value: text => Buffer.from(text) },
  decryptString: { value: bytes => bytes.toString() },
})

async function checkWorkspaceRecovery() {
  let stops = 0
  let ready = Promise.withResolvers()
  const controller = createMacWindow({
    options: { backgroundColor: '#1e1e1e', webPreferences: { partition: 'workspace-test' } },
    url: 'data:text/html,<title>Test</title>',
    start: async () => {}, stop: () => { stops++ }, menu: () => {}, configure: () => {},
    onUnlock: () => ready.resolve(),
  })
  controller.win.show = () => {}
  const timeout = setTimeout(() => ready.reject(Error('Workspace failed to open')), 10_000)
  try {
    await controller.show()
    await ready.promise
    const first = controller.contents
    assert.ok(first)
    first.emit('render-process-gone', {}, { reason: 'crashed' })
    assert.equal(stops, 1)
    assert.equal(controller.contents, null)
    assert.equal(controller.win.contentView.children.length, 0)
    ready = Promise.withResolvers()
    controller.unlock()
    await ready.promise
    assert.equal(prompts, 2)
    assert.ok(controller.contents && controller.contents !== first)
    assert.equal(controller.win.contentView.children.length, 1)
  } finally {
    clearTimeout(timeout)
    controller.win.destroy()
  }
}

async function until(predicate, message) {
  const deadline = Date.now() + 10_000
  while (!await predicate()) {
    if (Date.now() > deadline) throw Error(message)
    await wait(25)
  }
}

async function checkSecuritySettings() {
  // Intercept the whole session in memory. Never contact an installed copy.
  const partition = 'security-test'
  session.fromPartition(partition).protocol.handle('http', () =>
    new Response('<title>Security test</title>', { headers: { 'Content-Type': 'text/html' } }))
  const options = { backgroundColor: '#1e1e1e', webPreferences: {
    partition, contextIsolation: true, preload: lockFile('../preload.cjs'),
  } }
  let controller
  let starts = 0
  async function launch() {
    if (controller && !controller.win.isDestroyed()) controller.win.destroy()
    controller = createMacWindow({
      options, url: 'http://127.0.0.1',
      start: async () => { starts++ }, stop() {}, menu() {}, configure() {}, onUnlock() {},
    })
    controller.win.show = () => {}
    await controller.show()
  }
  const screen = expression => controller.win.webContents.executeJavaScript(expression)
  const security = method => controller.contents.executeJavaScript('window.invoicesDesktop.security.' + method)
  const open = () => until(() => controller.contents, 'Workspace did not open')
  const locked = (mode = 'numeric') => until(() => !controller.contents &&
    screen(`!!document.querySelector('#credential:not([hidden]) #secret[inputmode=${mode}]:enabled')`), 'Credential prompt missing')
  const submit = secret => screen(`
    document.querySelector('#secret').value = ${JSON.stringify(secret)}
    document.querySelector('form').requestSubmit()
  `)
  const before = prompts
  try {
    await launch()
    await open()
    const initial = await security('get()')
    assert.equal(initial.method, 'macos')
    const change = { method: 'pin', onStartup: false, autoLock: false, minutes: 10,
      onSystemLock: false, revision: initial.revision }
    const pin = '012345'
    const save = `save(${JSON.stringify({ ...change, secret: pin })})`
    cancelNext = true
    assert.match(await security(save + '.then(() => "", error => error.message)'), /macOS no ha autorizado/)
    assert.deepEqual(await security('get()'), initial)
    const saved = await security(save)
    assert.deepEqual(saved, { ...initial, ...change, revision: initial.revision + 1 })
    assert.equal(prompts, before + 3)
    powerMonitor.emit('lock-screen')
    assert.ok(controller.contents)
    powerMonitor.emit('unlock-screen')

    const detached = controller.contents
    await security('lock()')
    await locked()
    await assert.rejects(detached.executeJavaScript('window.invoicesDesktop.security.get()'))
    await submit('999999')
    await locked()
    assert.equal(starts, 1)
    assert.equal(await screen("document.querySelector('#secret').value"), '')
    await submit(pin)
    await open()
    assert.equal(prompts, before + 3)

    // A clean exit permits direct startup. Exiting while locked must never do so.
    await controller.shutdown()
    await launch()
    await open()
    assert.equal(prompts, before + 3)
    assert.deepEqual(await security('get()'), saved)
    powerMonitor.emit('user-did-resign-active')
    powerMonitor.emit('user-did-become-active')
    await locked()
    await launch()
    await locked()
    assert.equal(starts, 3)
    await screen("document.querySelector('#recovery').click()")
    await open()
    assert.equal(prompts, before + 4)

    // A password with spaces and non-ASCII characters must round-trip exactly.
    const password = { ...change, method: 'password', revision: saved.revision,
      onStartup: true, onSystemLock: true, secret: ' prueba de conexión 🔑 ' }
    await security(`save(${JSON.stringify(password)})`)
    await launch()
    await locked('text')
    assert.equal(starts, 4)
    await submit(password.secret)
    await open()
    assert.equal(prompts, before + 5)
    powerMonitor.emit('suspend')
    powerMonitor.emit('resume')
    await locked('text')
  } finally {
    controller?.win.destroy()
  }
}

// Use the real preload and Chromium styles. DOM clicks skip macOS drag regions.
const lockFile = name => fileURLToPath(new URL('../desktop/mac/' + name, import.meta.url))
app.whenReady().then(async () => {
  app.dock.hide()
  const win = new BrowserWindow({
    show: false,
    titleBarStyle: 'hidden',
    webPreferences: { partition: 'lock-test', preload: lockFile('lock.cjs'), sandbox: true },
  })
  await win.loadFile(lockFile('lock.html'))
  for (const state of ['locked', 'authenticating', 'cancelled', 'authenticating', 'opening', 'locked', 'opening']) {
    win.webContents.send('lock:state', state, true)
    // "opening" is the final state sent before the workspace covers the page.
    const result = await win.webContents.executeJavaScript(`({
      disabled: document.querySelector('button').disabled,
      regions: Array.from(document.querySelectorAll('*')).flatMap(el =>
        [null, '::before', '::after'].filter(pseudo =>
          getComputedStyle(el, pseudo).webkitAppRegion === 'drag'
        ).map(pseudo => el.tagName + (pseudo || ''))
      ),
    })`)
    assert.equal(result.disabled, state === 'opening' || state === 'authenticating', state)
    assert.deepEqual(result.regions, state === 'opening' ? [] : ['BODY::before'], state)
  }
  console.log('PASS macOS lock screen releases all drag regions on unlock')
  await checkWorkspaceRecovery()
  console.log('PASS macOS renderer exit locks storage and the next unlock creates a fresh workspace')
  await checkSecuritySettings()
  console.log('PASS security settings, cancellation, PIN, recovery and restart after manual or system lock')
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
