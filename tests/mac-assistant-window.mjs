import { app, BrowserWindow } from 'electron/main'
import { spawn } from 'node:child_process'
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
const profile = { id: 'a'.repeat(24), name: 'Perfil de prueba', taxId: 'B00000001', type: 'company', defaultCurrency: 'EUR',
  defaultVat: 21, defaultWithholding: 0, defaultSeries: 'SIM', isDefault: true }
const client = { id: 'b'.repeat(24), profileId: profile.id, name: 'Taller Norte', taxId: 'DEMO',
  address: 'Calle de prueba', city: 'Madrid', postalCode: '28001', country: 'España' }
const company = { ...client, id: 'e'.repeat(24), name: 'Grupo Brisa del Norte, S.L.', taxId: 'DEMO-BRISA' }
const namesake = { ...client, id: 'f'.repeat(24), name: 'Estudio Brisa', taxId: 'DEMO-ESTUDIO' }
function localDay(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}
const now = new Date()
const previous = localDay(new Date(now.getFullYear(), now.getMonth() - 1, 15))
const source = {
  id: 'd'.repeat(24), number: 'SIM-00028', profileId: profile.id, client, currency: 'EUR',
  emitter: { profileId: profile.id, profileType: profile.type, taxId: profile.taxId },
  issueDate: previous, dueDate: previous, status: 'paid', notes: 'Solo en el original', billingUnit: 'days',
  lines: [
    { description: 'Diseño', quantity: 2, unitPrice: 50, vat: 21, withholding: 0,
      subtotal: 100, vatAmount: 21, withholdingAmount: 0, lineTotal: 121 },
    { description: 'Maquetación', quantity: 1.5, unitPrice: 80, vat: 10, withholding: 0,
      subtotal: 120, vatAmount: 12, withholdingAmount: 0, lineTotal: 132 },
  ],
  subtotal: 220, vatAmount: 33, withholdingAmount: 0, grandTotal: 253,
}
const writes = []
const reports = []
const sourceReads = []
const historicalService = {
  ...source, id: '1'.repeat(24), number: 'SIM-00029', billingUnit: 'service',
  client: { ...company, name: 'Brisa anterior' },
  lines: [{ ...source.lines[0], description: 'Mantenimiento anual', quantity: 1, unitPrice: 100 }],
  subtotal: 100, vatAmount: 21, grandTotal: 121,
}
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
    if (url.searchParams.has('client')) return Response.json({ items: [], totals: [], ranking: [] }, { headers })
    const item = { id: 'c'.repeat(24), number: 'PRUEBA-1', profileId: profile.id, client, currency: 'EUR',
      status: 'paid', issueDate: url.searchParams.get('from'), subtotal: 100, vatAmount: 21, grandTotal: 121 }
    return Response.json({ items: [item], totals: [{ currency: 'EUR', count: 1, amount: 100 }], ranking: [] }, { headers })
  }
  if (url.pathname === '/api/accounting') {
    const accounts = { 430: 'Clientes', 477: 'IVA', 705: 'Ventas' }
    const entries = ['2025-11-03', '2026-02-14'].map((date, index) => {
      const n = index + 1
      return { id: String(n), date, kind: 'sale', taxes: [{ vat: 2100 * n, deductible: 0 }],
        lines: [{ account: '430', debit: 12100 * n, credit: 0 }, { account: '705', debit: 0, credit: 10000 * n },
          { account: '477', debit: 0, credit: 2100 * n }] }
    })
    return Response.json({ revision: 1, config: { regime: 'company', start: '2024-01-01' },
      accounts, pending: [], entries }, { headers })
  }
  if (url.pathname === '/api/reports/history') {
    sourceReads.push(request.headers.get('X-Profile-Id'))
    return Response.json([source, historicalService].map(({ id, profileId, number, issueDate, currency, status,
      billingUnit, client, lines }) => ({
      id, profileId, number, issueDate, currency, status, billingUnit,
      client: { id: client.id, name: client.name, taxId: client.taxId },
      lines: lines.map(({ description, quantity, unitPrice }) => ({ description, quantity, unitPrice })),
    })), { headers })
  }
  if (url.pathname === '/api/invoices') {
    sourceReads.push(request.headers.get('X-Profile-Id'))
    return Response.json([source, historicalService], { headers })
  }
  const data = url.pathname === '/api/profiles' ? [profile] : url.pathname === '/api/clients' ? [client, company, namesake] : []
  return Response.json(data, { headers })
}

app.whenReady().then(async () => {
  const timer = setTimeout(() => app.exit(1), 240_000)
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
    spawnSession: process.env.FACTURAMAS_TEST_MODEL === '1' ? undefined : () => spawn(process.execPath, ['-e', `
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const {id, prompt} = JSON.parse(line)
        const result = prompt === 'hola' ? { mode: 'chat', text: 'Buenas, ¿qué necesitas?' }
          : prompt.startsWith('Busca') ? { mode: 'customer', term: 'Taller Norte', assign: false }
          : { mode: prompt.startsWith('Hazle') ? 'repeat' : 'invoices' }
        console.log(JSON.stringify({id, result}))
      })
    `], { env: { ELECTRON_RUN_AS_NODE: '1' } }),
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
  async function clickVisible(label) {
    const button = `Array.from(document.querySelectorAll('.fm-assistant button:enabled'))
      .find(el => el.offsetWidth && el.textContent.trim() === ${JSON.stringify(label)})`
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
    await submit('hola')
    await until("!!document.querySelector('.ai-response .ai-text') && !!document.querySelector('.fm-assistant button[type=submit]')")
    assert.ok(await evaluate("document.querySelector('.ai-response .ai-text').innerText.trim().length > 2"))
    assert.equal(await evaluate("document.body.innerText.includes('No he podido determinar')"), false)
    assert.deepEqual(reports, [])
    assert.deepEqual(writes, [])
    if (process.env.FACTURAMAS_TEST_MODEL === '1') {
      // The first search is ambiguous, then the user refines by legal name
      // without saying “cliente” or repeating the requested amount.
      const quote = "document.querySelector('.ai-proposal')?.innerText"
      const done = "!!document.querySelector('.fm-assistant button[type=submit]')"
      await submit('¿Puedes hacer un presupuesto de 2400€ a Brisa?')
      await until(done + " && " + quote + "?.includes('Revisar presupuesto')")
      assert.match(await evaluate(quote), /2\.?400,00/)
      await submit('Busca el cliente Brisa y pon el nombre concreto')
      await until(done + " && document.querySelectorAll('.ai-customer button').length === 2")
      assert.match(await evaluate(quote), /2\.?400,00/)
      await submit('¿Y por Grupo Brisa?')
      await until(done + " && " + quote + "?.includes('DEMO-BRISA')")
      assert.ok((await evaluate(quote)).includes(company.name))
      await submit('Te has olvidado de lo que estábamos haciendo')
      await until(done + " && !!document.querySelector('.ai-thread .ai-turn:last-child .ai-response .ai-text')")
      const summary = await evaluate("document.querySelector('.ai-thread .ai-turn:last-child .ai-response .ai-text').innerText")
      assert.match(summary, /presupuesto/i)
      assert.match(await evaluate(quote), /2\.?400,00/)
      assert.ok((await evaluate(quote)).includes(company.name))
      assert.deepEqual(sourceReads, [])
      await clickVisible('Consultar historial')
      await clickVisible('Usar en el chat')
      await until(quote + "?.includes('Mantenimiento anual') && !" + quote + "?.includes('Usar en el chat')")
      assert.match(await evaluate(quote), /2\.?400,00/)
      assert.ok((await evaluate(quote)).includes(company.name))
      assert.deepEqual(sourceReads, [profile.id])
      await clickVisible('Deshacer último cambio')
      await until(quote + "?.includes('Concepto por completar')")
      await submit('El concepto es consultoría')
      await until(done + " && " + quote + "?.toLowerCase().includes('consultoría')")
      assert.ok((await evaluate(quote)).includes(company.taxId))
      assert.match(await evaluate(quote), /2\.?400,00/)
      assert.deepEqual(reports, [])
      await clickVisible('Conceptos')
      await until("!!document.querySelector('[aria-label=\"Concepto a buscar\"]')")
      await evaluate(`(() => {
        const input = document.querySelector('.ai-finder input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, 'Mantenimiento anual')
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })()`)
      await clickVisible('Buscar conceptos')
      await until("document.querySelector('.ai-finder-results')?.innerText.includes('SIM-00029')")
      assert.deepEqual(sourceReads, [profile.id, profile.id])
      await evaluate("document.querySelector('.ai-finder-head button').click()")
      await clickVisible('Análisis')
      await until("!!document.querySelector('.ai-finance-controls select')")
      await evaluate(`(() => {
        const select = document.querySelector('.ai-finance-controls select')
        select.value = 'customers'
        select.dispatchEvent(new Event('change',{bubbles:true}))
      })()`)
      await until("document.querySelector('.ai-finance-results')?.innerText.includes('Taller Norte')")
      await evaluate("document.querySelector('.ai-finance header button').click()")
      await submit('Concentración de clientes de 2025')
      await until(done + " && document.body.innerText.includes('Concentración de clientes') && " +
        "Array.from(document.querySelectorAll('.ai-answer')).some(e => e.innerText.includes('Taller Norte'))")
      assert.match(await evaluate(quote), /2\.?400,00/)
      assert.equal(reports.at(-1)?.from, '2025-01-01')
      assert.ok(reports.every(report => report.profile === profile.id))
      // Replay mismatches from the isolated intent benchmark through the
      // complete renderer with real native sessions and synthetic sources.
      async function restart() {
        await clickVisible('Limpiar conversación')
        await until("!document.querySelector('.ai-turn')")
      }
      await restart()
      await submit('Presupuestos abiertos')
      await until(done + " && document.body.innerText.includes('Presupuestos abiertos')")
      await submit('Ahora solo los aceptados')
      await until(done + " && document.body.innerText.includes('Presupuestos aceptados')")
      await restart()
      await submit('Muéstrame las facturas de «Mayo»')
      await until(done + " && document.querySelector('.ai-answer p')?.innerText.includes('Mayo')")
      assert.equal(reports.at(-1)?.client, 'Mayo')
      assert.equal(reports.at(-1)?.from, undefined)
      await restart()
      await submit('Prepara una factura mensual de 500 euros para Río Azul cada día 1')
      await until(done + " && " + quote + "?.includes('Revisar programación')")
      assert.match(await evaluate(quote), /500,00/)
      await restart()
      await submit('Factura cuatro horas de diseño a 35 €/h a Río Azul')
      await until(done + " && " + quote + "?.includes('Revisar factura')")
      await submit('¿Qué es una fecha de vencimiento?')
      await until(done)
      await submit('Ponle diez días')
      await until(done + " && " + quote + "?.includes('Plazo de pago de 10 días')")
      assert.match(await evaluate(quote), /140,00/)
      await restart()
      await submit('Compara este año con el pasado')
      await until("document.body.innerText.includes('Comparativa anual')")
      await until("document.body.innerText.includes('De ellas, pagadas')")
      console.log('PASS conceptos, análisis y cinco recorridos de seguimiento')
      reports.length = 0
      assert.deepEqual(writes, [])
    }
    await clickVisible('Limpiar conversación')
    await until("!document.querySelector('.ai-turn')")
    const draft = "document.querySelector('.ai-proposal')?.innerText"
    await submit('A Taller Norte le dediqué ocho horas al soporte, a 65 la hora')
    await until(draft + "?.includes('520,00')")
    assert.match(await evaluate(draft), /Taller Norte/i)
    assert.match(await evaluate(draft), /soporte/i)
    await submit('Perdona, al final fueron seis')
    await until(draft + "?.includes('390,00')")
    await submit('Que sea presupuesto y dale 30 días de validez')
    await until(draft + "?.includes('Validez de 30 días')")
    assert.ok(await evaluate(draft + ".includes('390,00')"))
    await clickVisible('Deshacer último cambio')
    await until(draft + "?.includes('Revisar factura')")
    assert.ok(await evaluate(draft + ".includes('390,00')"))
    assert.deepEqual(writes, [])
    await clickVisible('Limpiar conversación')
    await until("!document.querySelector('.ai-turn')")
    await submit('Para Taller Norte, 8 horas de soporte a 65 euros la hora.')
    await until("!!document.querySelector('.ai-answer .primary')")
    assert.equal(await evaluate('location.pathname'), '/assistant')
    await evaluate("document.querySelector('.ai-answer .primary').click()")
    await until("location.pathname === '/invoices/new' && document.body.innerText.includes('Borrador con IA')")
    await until("Array.from(document.querySelectorAll('input')).some(el => el.value === '65')")
    app.emit('open-url', { preventDefault() {} }, 'facturamas://assistant/query')
    await until("location.pathname === '/assistant' && document.body.innerText.includes('Comparar años')")
    await submit('¿Cuánto facturé sin IVA en octubre de 2025?')
    await until("Array.from(document.querySelectorAll('.ai-answer b')).some(el => el.offsetWidth && el.textContent.includes('100,00'))")
    await submit('¿Y en noviembre?')
    await until("Array.from(document.querySelectorAll('.ai-answer')).filter(el => el.offsetWidth).length === 2")
    assert.deepEqual(reports, [
      { profile: profile.id, from: '2025-10-01', to: '2025-10-31', metric: 'base' },
      { profile: profile.id, from: '2025-11-01', to: '2025-11-30', metric: 'base' },
    ])
    // Both the original Chat and the first invoice draft remain mounted in hidden tabs.
    await clickVisible('Chat')
    await until("Array.from(document.querySelectorAll('.ai-modes button[aria-pressed=true]')).some(el => el.offsetWidth && el.textContent === 'Chat')")
    const latest = "Array.from(document.querySelectorAll('.ai-answer')).filter(el => el.offsetWidth).at(-1)?.innerText"
    await submit('¿Cómo vamos el primer trimestre de 2026?')
    await until(latest + "?.includes('Resumen trimestral')")
    await submit('¿Y el IVA?')
    await until(latest + "?.includes('IVA trimestral') && " + latest + "?.includes('42,00')")
    await submit('Compáralo con el anterior')
    await until(latest + "?.includes('Comparativa trimestral') && " + latest + "?.includes('21,00')")
    assert.ok(await evaluate(latest + ".includes('42,00')"))
    await submit('Busca al cliente Taller Norte')
    await until(`Array.from(document.querySelectorAll('.ai-answer a')).some(el =>
      el.offsetWidth && el.pathname === '/clients/${client.id}/edit' && el.textContent.includes('Taller Norte'))`)
    const beforeRepeat = sourceReads.length
    await submit('Hazle a este cliente la misma factura que el mes pasado')
    await clickVisible('Elegir ' + source.number)
    await clickVisible('Revisar nueva factura')
    const form = "Array.from(document.forms).find(el => el.offsetWidth && el.elements.namedItem('client.id'))"
    await until(`location.pathname === '/invoices/new' && ${form}?.elements.namedItem('client.id').value === '${client.id}'`)
    const values = await evaluate(`Object.fromEntries(new FormData(${form}))`)
    assert.equal(values['client.name'], client.name)
    assert.equal(values['client.taxId'], client.taxId)
    assert.equal(values.billingUnit, 'days')
    assert.equal(values.status, 'issued')
    assert.equal(values.issueDate, localDay(new Date()))
    assert.equal(values.dueDate, values.issueDate)
    assert.equal(values.notes, '')
    assert.equal(Object.keys(values).filter(key => key.endsWith('.description')).length, 2)
    for (const [index, line] of source.lines.entries()) {
      for (const key of ['description', 'quantity', 'unitPrice', 'vat', 'withholding']) {
        const field = 'lines.' + index + '.' + key
        assert.equal(values[field], String(line[key]), field)
      }
    }
    assert.equal(await evaluate(form + ".innerText.includes('253,00')"), true)
    assert.ok(sourceReads.length > beforeRepeat)
    assert.ok(sourceReads.slice(beforeRepeat).every(id => id === profile.id))
    assert.deepEqual(writes, [])
    console.log('PASS disponibilidad, saludo, corrección a 390 €, validez, deshacer, borrador, base sin IVA, comparación de IVA entre ejercicios, seguimiento y repetición de dos líneas sin escrituras')
    app.exit(0)
  } catch (error) {
    console.error(error.message, await evaluate('document.body.innerText.slice(0, 900)'))
    app.exit(1)
  } finally { clearTimeout(timer); service.stop() }
}).catch(error => { console.error(error.message); app.exit(1) })
