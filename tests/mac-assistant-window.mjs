import { app, BrowserWindow } from 'electron/main'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createAssistantLinks } from '../desktop/mac/assistant-links.mjs'
import { createAssistant, runAssistant } from '../desktop/mac/assistant.mjs'

// Real Chromium + sandboxed preload. An in-memory partition intercepts every
// request, so even a running copy of Facturamas cannot receive our fixtures.
const root = join(import.meta.dirname, '..', 'desktop')
const origin = 'http://127.0.0.1:5174'
const profile = { id: 'a'.repeat(24), name: 'Perfil de prueba', type: 'company', defaultCurrency: 'EUR',
  defaultVat: 21, defaultWithholding: 0, defaultSeries: 'SIM', isDefault: true }
const client = { id: 'b'.repeat(24), profileId: profile.id, name: 'Taller Norte', taxId: 'DEMO',
  address: 'Calle de prueba', city: 'Madrid', postalCode: '28001', country: 'España' }
const writes = []
const reports = []
const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS' }
async function fixture(request) {
  const url = new URL(request.url)
  if (request.method === 'OPTIONS') return new Response(null, { headers })
  if (request.method !== 'GET') writes.push(url.pathname)
  if (url.origin === origin) {
    const file = /^\/(?:assets\/[\w.-]+\.(?:css|js)|accent\.css)$/.test(url.pathname) ? url.pathname : '/index.html'
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : 'text/css'
    return new Response(await readFile(join(root, 'frontend-dist', file)), { headers: { 'Content-Type': type + ';charset=utf-8' } })
  }
  if (url.pathname === '/api/reports/invoices') {
    reports.push({ profile: request.headers.get('X-Profile-Id'), ...Object.fromEntries(url.searchParams) })
    const item = { id: 'c'.repeat(24), number: 'PRUEBA-1', profileId: profile.id, client, currency: 'EUR',
      status: 'paid', issueDate: url.searchParams.get('from'), subtotal: 100, vatAmount: 21, grandTotal: 121 }
    return Response.json({ items: [item], totals: [{ currency: 'EUR', count: 1, amount: 100 }], ranking: [] }, { headers })
  }
  const data = url.pathname === '/api/profiles' ? [profile] : url.pathname === '/api/clients' ? [client] : []
  return Response.json(data, { headers })
}

app.whenReady().then(async () => {
  const timer = setTimeout(() => app.exit(1), 70_000)
  app.dock.hide()
  const win = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, partition: 'assistant-test', preload: join(root, 'preload.cjs'),
  } })
  const contents = win.webContents
  contents.session.protocol.handle('http', fixture)
  contents.session.protocol.handle('https', () => Response.json({}, { headers }))
  let compatible = false
  const service = createAssistant({
    origin, current: () => contents,
    executable: process.env.FACTURAMAS_TEST_ASSISTANT || join(root, 'bin', 'facturamas-assistant'),
    run: (path, request, signal) => {
      if (!compatible) return { available: false, reason: 'Equipo incompatible' }
      if (process.env.FACTURAMAS_TEST_MODEL === '1') return runAssistant(path, request, signal)
      if (request.task === 'route') return { mode: 'invoices' }
      if (request.task === 'query') {
        const fields = reports.length ? { mes: 11, anio: null } : { mes: 10, anio: 2025, metrica: 'base' }
        return { accion: 'total', cliente: '', estado: 'all', periodo: 'all', minimo: null, ...fields }
      }
      return request.task === 'status' ? { available: true } :
        { cliente: client.name, concepto: 'Soporte', horas: 8, precioHora: 65, vencimientoDias: null }
    },
  })
  service.attach(contents)
  const links = createAssistantLinks({ app, current: () => contents, activate: () => {}, origin })
  links.attach(contents)
  const evaluate = expression => contents.executeJavaScript(expression)
  async function until(condition) {
    const start = Date.now()
    while (!await evaluate(condition)) {
      if (Date.now() - start > 45000) throw Error('No se cumplió la condición de la prueba ' + condition)
      await wait(100)
    }
  }
  async function submit(prompt) {
    await until("!!Array.from(document.querySelectorAll('.fm-assistant textarea')).find(el => el.offsetWidth && !el.disabled)")
    await evaluate(`(() => {
      const field = Array.from(document.querySelectorAll('.fm-assistant textarea')).find(el => el.offsetWidth)
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field, ${JSON.stringify(prompt)})
      field.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    const button = "Array.from(document.querySelectorAll('.fm-assistant button[type=submit]:enabled')).find(el => el.offsetWidth)"
    await until('!!' + button)
    await evaluate(button + '.click()')
  }
  try {
    await win.loadURL(origin + '/assistant')
    await until("document.body.innerText.includes('Equipo incompatible')")
    assert.equal(await evaluate("document.querySelector('.fm-assistant input').disabled"), true)
    assert.equal(await evaluate("!!document.querySelector('.fm-sidebar a[href=\"/assistant\"]')"), false)
    compatible = true
    contents.send('facturamas:unlocked')
    await until("!!document.querySelector('.fm-assistant input:enabled')")
    await evaluate("document.querySelector('.fm-assistant input').click()")
    await submit('Para Taller Norte, 8 horas de soporte a 65 euros la hora.')
    await until("!!document.querySelector('.ai-answer .primary')")
    assert.equal(await evaluate('location.pathname'), '/assistant')
    await evaluate("document.querySelector('.ai-answer .primary').click()")
    await until("location.pathname === '/invoices/new' && document.body.innerText.includes('Borrador con IA')")
    await until("Array.from(document.querySelectorAll('input')).some(el => el.value === '65')")
    app.emit('open-url', { preventDefault() {} }, 'facturamas://assistant/query')
    await until("location.pathname === '/assistant' && document.body.innerText.includes('Comparar años')")
    await submit('¿Cuánto facturé sin IVA en octubre de 2025?')
    await until("document.querySelector('.ai-answer b')?.textContent.includes('100,00')")
    await submit('¿Y en noviembre?')
    await until("Array.from(document.querySelectorAll('.ai-answer')).filter(el => el.offsetWidth).length === 2")
    assert.deepEqual(reports, [
      { profile: profile.id, from: '2025-10-01', to: '2025-10-31', metric: 'base' },
      { profile: profile.id, from: '2025-11-01', to: '2025-11-30', metric: 'base' },
    ])
    assert.deepEqual(writes, [])
    console.log('PASS disponibilidad, borrador, base sin IVA y seguimiento por mes sin escrituras')
    app.exit(0)
  } catch (error) {
    console.error(error.message, await evaluate('document.body.innerText.slice(0, 900)'))
    app.exit(1)
  } finally { clearTimeout(timer); service.stop() }
}).catch(error => { console.error(error.message); app.exit(1) })
