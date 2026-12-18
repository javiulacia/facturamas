import { app, BrowserWindow, systemPreferences } from 'electron/main'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createMacWindow } from '../desktop/mac/window.mjs'

// In-process test stubs only. No Touch ID dialog, database or API is used.
async function checkWorkspaceRecovery() {
  let prompts = 0
  let stops = 0
  let ready = Promise.withResolvers()
  Object.defineProperty(systemPreferences, 'promptTouchID', { value: async () => { prompts++ } })
  Object.defineProperty(systemPreferences, 'canPromptTouchID', { value: () => true })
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
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
