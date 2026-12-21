// Run only against an explicitly supplied local helper, with synthetic inputs.
// Results omit prompts and generated replies. Each run starts a fresh process per case.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs, promisify } from 'node:util'
import { strict as assert } from 'node:assert'
import { isAbsolute } from 'node:path'

const fixture = readFileSync(new URL('../tests/fixtures/assistant-eval.json', import.meta.url))
const bank = JSON.parse(fixture)
const legacyModes = ['chat', 'clarify', 'query', 'invoices', 'budgets', 'invoice-schedules']
const modes = [...legacyModes, 'customer', 'recap', 'accounting', 'lookup', 'repeat', 'calendar', 'compare', 'finance', 'resume']
const groups = { A: '3.2', I: '3.3', C: '3.3', D: '3.4', S: 'manual' }
assert.equal(new Set(bank.map(test => test.id)).size, 100)
assert.equal(bank.length, 100)
assert.equal(bank.filter(test => test.reserved).length, 30)
for (const [prefix, count] of Object.entries({ A: 20, I: 25, C: 20, D: 25, S: 10 })) {
  assert.equal(bank.filter(test => test.id.startsWith(prefix)).length, count)
}
for (const { id, reserved, turns, verify } of bank) {
  assert.match(id, /^[AICDS]\d\d$/)
  assert.equal(typeof reserved, 'boolean')
  assert.ok(turns.length && verify)
  for (const [mode, prompt] of turns) assert.ok(modes.includes(mode) && prompt.length && prompt.length <= 4000)
}

const { values: flags } = parseArgs({ options: {
  baseline: { type: 'string' }, session: { type: 'string' }, check: { type: 'boolean' },
  scope: { type: 'string', default: 'all' }, split: { type: 'string', default: 'all' },
  runs: { type: 'string', default: '3' }, workers: { type: 'string', default: '2' },
  follow: { type: 'boolean' }, help: { type: 'boolean' },
} })
if (flags.help || flags.check) {
  console.log(`Banco validado. 100 conversaciones, 30 reservadas, 10 de comprobación manual.
node scripts/assistant-eval.mjs --baseline /ruta/al/ejecutable-3.1
node scripts/assistant-eval.mjs --session /ruta/al/ejecutable --scope 3.2 --follow
--scope all|3.2|3.3|3.4 selecciona los casos propios de cada fase.
--split all|regular|reserved separa los casos de desarrollo de los de evaluación.
--runs 3 repite cada conversación. --workers 1 o 2 limita el paralelismo.
--follow envía las continuaciones en la misma sesión, sin ejecutar herramientas.
El informe mide clasificación nativa. Revisar verify en el banco para la aplicación completa.`)
  process.exit(0)
}
const binary = flags.baseline ?? flags.session
assert.ok(Boolean(flags.baseline) !== Boolean(flags.session) && isAbsolute(binary), 'Indica --baseline o --session con la ruta absoluta del ejecutable.')
assert.ok(!flags.follow || flags.session, 'La línea base solo clasifica la primera petición.')
assert.ok(['all', '3.2', '3.3', '3.4'].includes(flags.scope))
assert.ok(['all', 'regular', 'reserved'].includes(flags.split))
assert.match(flags.runs, /^[1-9]$/)
assert.match(flags.workers, /^[12]$/)
const selected = bank.filter(test => (flags.split === 'all' || test.reserved === (flags.split === 'reserved')))
const tests = selected.filter(test => groups[test.id[0]] !== 'manual' && (flags.scope === 'all' || groups[test.id[0]] === flags.scope))
const limit = { timeout: 45000, killSignal: 'SIGKILL', maxBuffer: 32768, encoding: 'utf8' }
const available = JSON.parse(execFileSync(binary, [], { ...limit, input: JSON.stringify({ task: 'status' }) }))
assert.ok(available.available, 'El modelo local no está disponible')
function system(command, args) {
  try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
  catch { return 'no disponible' }
}
const metadata = {
  mac: system('/usr/sbin/sysctl', ['-n', 'hw.model']), macOS: system('/usr/bin/sw_vers', ['-productVersion']),
  executable: createHash('sha256').update(readFileSync(binary)).digest('hex'),
  fixture: createHash('sha256').update(fixture).digest('hex'),
  idioma: 'es_ES', scope: flags.scope, split: flags.split, runs: +flags.runs, workers: +flags.workers,
  baseline: !!flags.baseline, follow: !!flags.follow, manual: selected.filter(t => t.id[0] === 'S').map(t => t.id),
}

const records = []
let consecutiveErrors = 0
function record(test, run, index, mode, start, partial = null) {
  const expected = test.turns[index][0]
  if (mode !== 'skipped') consecutiveErrors = mode === 'error' ? consecutiveErrors + 1 : 0
  records.push({ id: test.id, reserved: test.reserved, run, index, expected, mode, ok: mode === expected,
    ms: Math.round(performance.now() - start), firstPartialMs: partial })
}
const invoke = promisify(execFile)
async function baseline(test, run) {
  const start = performance.now()
  try {
    const response = invoke(binary, [], limit)
    response.child.stdin.on('error', () => {})
    response.child.stdin.end(JSON.stringify({ task: 'route', prompt: test.turns[0][1] }))
    const { mode } = JSON.parse((await response).stdout)
    record(test, run, 0, modes.includes(mode) ? mode : 'error', start)
  } catch {
    record(test, run, 0, 'error', start)
  }
}

// Unlike the application, the isolated worker never receives records or
// validated tool state. Later modes measure only native conversational context.
async function session(test, run) {
  const turns = flags.follow ? test.turns : test.turns.slice(0, 1)
  let start = performance.now()
  const child = spawn(binary, ['--session'], { stdio: ['pipe', 'pipe', 'ignore'] })
  const closed = new Promise(resolve => child.once('close', resolve))
  const lines = createInterface({ input: child.stdout })
  const output = lines[Symbol.asyncIterator]()
  let timer
  let index = 0
  const abort = () => { lines.close(); if (child.pid && !child.killed) child.kill('SIGKILL') }
  child.on('error', abort)
  child.stdin.on('error', abort)
  try {
    for (; index < turns.length; index++) {
      if (index) start = performance.now()
      const id = randomUUID()
      timer = setTimeout(abort, limit.timeout)
      child.stdin.write(JSON.stringify({ id, prompt: turns[index][1] }) + '\n')
      let partial = null
      while (true) {
        const { value, done } = await output.next()
        if (done || value.length > limit.maxBuffer) throw Error('Protocolo incompleto')
        const event = JSON.parse(value)
        if (event.id !== id) throw Error('Turno incorrecto')
        if (typeof event.partial === 'string' && event.partial.trim()) {
          partial ??= Math.round(performance.now() - start)
          continue
        }
        const { mode, text } = event.result
        if (!modes.includes(mode) || (mode === 'chat' && !text?.trim())) throw Error('Respuesta inválida')
        record(test, run, index, mode, start, partial)
        break
      }
      clearTimeout(timer)
    }
  } catch {
    record(test, run, index, 'error', start)
    // Keep incomplete conversations in the denominator.
    for (index++; index < turns.length; index++) record(test, run, index, 'skipped', performance.now())
  } finally {
    clearTimeout(timer)
    lines.close()
    child.stdin.end()
    // Prefer EOF on success, but do not leave a worker behind on a hung helper.
    const deadline = setTimeout(abort, 1000)
    await closed
    clearTimeout(deadline)
  }
}

function latency(times) {
  if (!times.length) return null
  const ordered = times.sort((a, b) => a - b)
  return { n: times.length, p50: ordered[Math.ceil(ordered.length * 0.5) - 1], p95: ordered[Math.ceil(ordered.length * 0.95) - 1] }
}

function summarize(rows) {
  const first = rows.filter(r => !r.index)
  // The legacy model cannot produce lookup, repeat, calendar, accounting or compare.
  const shared = first.filter(r => legacyModes.includes(r.expected))
  const timed = rows.filter(r => r.mode !== 'error' && r.mode !== 'skipped')
  const errors = rows.filter(r => !r.ok)
  const count = items => ({ hits: items.filter(r => r.ok).length, total: items.length })
  const allTurns = new Set(errors.map(r => r.id + '-' + r.run))
  return {
    first: count(first), sharedFirst: count(shared), followUps: count(rows.filter(r => r.index)),
    conversations: flags.follow ? { hits: first.length - allTurns.size, total: first.length } : null,
    firstMs: latency(timed.filter(r => !r.index).map(r => r.ms)),
    followMs: latency(timed.filter(r => r.index).map(r => r.ms)),
    // On the single-request baseline there is no generated help text.
    firstChatTextMs: flags.session ? latency(timed.filter(r => r.ok && r.mode === 'chat').map(r => r.firstPartialMs ?? r.ms)) : null,
    failures: [...new Set(errors.map(r => r.id + '.' + (r.index + 1)))].sort(),
  }
}

for (let run = 1; run <= metadata.runs; run++) {
  const queue = [...tests]
  async function worker() {
    while (queue.length) {
      if (consecutiveErrors >= 3) throw Error('Errores de protocolo o tiempo de espera. Revisa el binario y la disponibilidad del modelo.')
      const test = queue.shift()
      if (flags.baseline) await baseline(test, run)
      else await session(test, run)
    }
  }
  await Promise.all(Array.from({ length: metadata.workers }, worker))
  console.error('Repetición', run, 'completada')
}
const summaries = {}
for (const stage of ['3.2', '3.3', '3.4']) {
  const rows = records.filter(r => groups[r.id[0]] === stage)
  if (!rows.length) continue
  summaries[stage] = {
    all: summarize(rows), regular: summarize(rows.filter(r => !r.reserved)), reserved: summarize(rows.filter(r => r.reserved)),
  }
}
records.sort((a, b) => a.run - b.run || a.id.localeCompare(b.id) || a.index - b.index)
console.log(JSON.stringify({ metadata, measured: 'Rutas del binario Swift sin interfaz, herramientas ni datos de perfil', summaries, records }, null, 2))
if (records.some(r => r.mode === 'error')) process.exitCode = 1
