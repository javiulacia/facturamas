import { execFile, spawn } from 'node:child_process'

// Stdin keeps document text out of the process list. Never forward system
// errors (which may contain input), environment secrets or the session token.
export function runAssistant(executable, request, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, [], {
      signal, timeout: 60_000, maxBuffer: 32768, env: { LANG: 'es_ES.UTF-8' },
    }, (error, output) => {
      if (error) return reject(error)
      try { resolve(JSON.parse(output)) } catch { reject(Error('Respuesta no válida')) }
    })
    child.stdin.on('error', () => {}) // Process exit or early cancellation.
    child.stdin.end(JSON.stringify(request))
  })
}

const cancelled = { error: 'Solicitud cancelada.' }
const invalid = { error: 'Sesión no válida.' }
const failed = { error: 'Se interrumpió el asistente local. Vuelve a intentarlo.' }
const busy = { error: 'Espera a que termine la solicitud anterior.' }
const profileId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const text = (value, max) => typeof value === 'string' && value.length <= max && !!value.trim()
const modes = new Set(['chat', 'query', 'invoices', 'budgets', 'invoice-schedules', 'lookup',
  'accounting', 'repeat', 'calendar', 'compare', 'clarify', 'customer', 'recap', 'resume', 'finance'])
const tasks = new Set(['draft', 'sales', 'quarter', 'customers', 'bank', 'expense', 'budgets', 'finance'])

// The helper only proposes a query. An unexpected property may be a filter:
// reject the entire suggestion instead of converting it to a broader report.
function validFinance(result) {
  const { topic, year, days, sequence } = result
  const yearly = ['profit', 'customers', 'suppliers', 'checks', 'annual'].includes(topic)
  const filter = yearly ? 'year' : topic === 'cash' ? 'days' : topic === 'entry' ? 'sequence' : undefined
  if (Object.keys(result).some(key => key !== 'mode' && key !== 'topic' && key !== filter)) return false
  if (yearly) return year === undefined || (Number.isInteger(year) && year >= 1901 && year <= new Date().getFullYear())
  if (topic === 'cash') return days === undefined || [7, 30, 90].includes(days)
  if (topic === 'entry') return sequence === undefined || (Number.isSafeInteger(sequence) && sequence > 0)
  return topic === 'risk'
}

// A tool result is never a prompt. Only project the state flags understood
// by the native planner, even if a renderer passes a larger object.
function taskContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { draft, missing, customer, search, tasks: available, active, pending, finance } = value
  if (draft !== undefined && !['invoices', 'budgets', 'invoice-schedules'].includes(draft)) return
  if (customer !== undefined && !['unverified', 'selected'].includes(customer)) return
  if (search !== undefined && !['none', 'one', 'many'].includes(search)) return
  if (missing !== undefined && (!Array.isArray(missing) || missing.length > 4 ||
      !missing.every(key => ['cliente', 'concepto', 'horas', 'precio'].includes(key)))) return
  if (available !== undefined && (!Array.isArray(available) || available.length > tasks.size ||
      available.some(key => !tasks.has(key)) || available.length !== new Set(available).size)) return
  if (active !== undefined && !available?.includes(active)) return
  if (pending !== undefined && !['task', 'question', 'customer'].includes(pending)) return
  if (finance !== undefined && (active !== 'finance' || !validFinance({ topic: finance }))) return
  return { draft, missing, customer, search, tasks: available, active, pending, finance }
}

function validHistory(history) {
  if (!Array.isArray(history) || history.length > 4) return false
  let length = 0
  for (const pair of history) {
    if (!text(pair?.user, 4000) || !text(pair.assistant, 1600)) return false
    length += pair.user.length + pair.assistant.length
  }
  return length <= 4000
}

function spawnConversation(executable) {
  return spawn(executable, ['--session'], { stdio: ['pipe', 'pipe', 'ignore'], env: { LANG: 'es_ES.UTF-8' } })
}

// One process owns one transcript. A cancelled turn invalidates the process,
// so the next request can only resume from previously confirmed exchanges.
function conversation(child, remove) {
  let pending
  let closed = false
  let buffer = ''

  function finish(result) {
    if (!pending) return
    clearTimeout(pending.timer)
    pending.resolve(result)
    pending = undefined
  }

  function close(result = cancelled) {
    if (closed) return
    closed = true
    remove()
    finish(result)
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.exitCode == null && !child.signalCode) child.kill()
  }

  function receive(line) {
    const message = JSON.parse(line)
    if (!pending || message?.id !== pending.id) return close(failed)
    if (!pending.authorized()) return close()
    if (text(message.partial, 1600) && message.result === undefined) {
      pending.partial(message.partial)
      return
    }
    const result = message.result
    if (text(result?.error, 1600)) return close({ error: result.error })
    if (!modes.has(result?.mode) || (result.mode === 'chat' && !text(result.text, 1600))) return close(failed)
    if (result.mode === 'finance') return validFinance(result) ? finish(result) : close(failed)
    const answer = { mode: result.mode }
    if (['chat', 'clarify', 'recap'].includes(result.mode) && text(result.text, 1600)) answer.text = result.text
    if (['invoices', 'budgets'].includes(result.mode) && result.edit === 'undo') answer.edit = 'undo'
    if (result.mode === 'resume' && result.target !== undefined) {
      if (!pending.tasks?.includes(result.target)) return close(failed)
      answer.target = result.target
    }
    if (result.mode === 'customer') {
      if (typeof result.term !== 'string' || result.term.length > 250 || typeof result.assign !== 'boolean') return close(failed)
      answer.term = result.term.trim()
      answer.assign = result.assign
    }
    finish(answer)
  }

  function fail() { close(failed) }
  child.on('error', fail)
  child.once('close', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    if (closed) return
    if (!pending || (pending.size += chunk.length) > 2 * 1024 * 1024) return fail()
    buffer += chunk
    try {
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        if (end > 32768) return fail()
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        receive(line)
        if (closed) return
      }
      if (buffer.length > 32768 || (!pending && buffer)) fail()
    } catch { fail() }
  })

  return {
    close,
    get active() { return !!pending },
    turn(request, authorized, partial) {
      if (closed || pending) return busy
      return new Promise(resolve => {
        pending = { id: request.id, tasks: request.context?.tasks, authorized, partial, resolve, size: 0, timer: setTimeout(fail, 60_000) }
        try { child.stdin.write(JSON.stringify(request) + '\n') } catch { fail() }
      })
    },
  }
}

export function createAssistant({ origin, current, executable, run = runAssistant, spawnSession = spawnConversation }) {
  const jobs = new Set()
  const sessions = new Map()
  const load = () => jobs.size + [...sessions.values()].filter(session => session.worker.active).length
  function cancelJob(job) {
    jobs.delete(job)
    job.controller.abort()
  }
  function stop() {
    for (const { worker } of sessions.values()) worker.close()
    for (const job of jobs) cancelJob(job)
  }
  function attach(contents) {
    function authorized(event) {
      try {
        return current() === contents && !contents.isDestroyed() && !!event.senderFrame &&
          event.senderFrame === contents.mainFrame && new URL(contents.getURL()).origin === origin
      } catch { return false }
    }
    function detach() {
      for (const item of sessions.values()) if (item.contents === contents) item.worker.close()
      for (const job of jobs) if (job.contents === contents) cancelJob(job)
    }
    contents.once?.('destroyed', detach)
    contents.on?.('render-process-gone', detach)
    contents.on?.('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) detach()
    })
    contents.ipc.on?.('assistant:close', (event, profile, session) => {
      if (!authorized(event) || !profileId(profile) || !uuid(session)) return
      const item = sessions.get(session)
      if (item?.profile === profile && item.contents === contents) item.worker.close()
    })
    contents.ipc.handle('assistant:turn', async (event, profile, session, key, prompt, history, focus, context) => {
      if (!authorized(event) || !profileId(profile) || !uuid(session) || !uuid(key)) return invalid
      if (!text(prompt, 4000) || !validHistory(history)) return { error: 'Solicitud no válida.' }
      let item = sessions.get(session)
      if (item && (item.profile !== profile || item.contents !== contents)) return invalid
      if (item?.worker.active || load() >= 3) return busy
      const request = { id: key, prompt, history: history.map(({ user, assistant }) => ({ user, assistant })) }
      if (context !== undefined) {
        request.context = taskContext(context)
        if (!request.context) return invalid
      }
      if (focus !== undefined) {
        if (!['invoices', 'budgets', 'invoice-schedules', 'query', 'accounting', 'lookup'].includes(focus)) return invalid
        request.focus = focus
      }
      if (!item) {
        // Bound memory for inactive tabs. A returning tab can send its own
        // short history again, never the contents of another conversation.
        if (sessions.size >= 4) {
          const idle = [...sessions.values()].find(entry => !entry.worker.active)
          if (!idle) return busy
          idle.worker.close()
        }
        try {
          const worker = conversation(spawnSession(executable), () => sessions.delete(session))
          item = { worker, contents, profile }
          } catch { return failed }
      }
      sessions.delete(session)
      sessions.set(session, item)
      const active = () => sessions.get(session) === item && authorized(event)
      const result = await item.worker.turn(request, active, snapshot =>
        contents.send('assistant:partial', profile, session, key, snapshot))
      return authorized(event) && (result.error || active()) ? result : cancelled
    })
    contents.ipc.handle('assistant:local', async (event, id, key, task, prompt) => {
      if (!authorized(event) || !profileId(id) ||
          typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) return invalid
      const existing = [...jobs].find(job => job.contents === contents && job.id === id && job.key === key)
      if (task === 'cancel') {
        if (existing) cancelJob(existing)
        return {}
      }
      if (!['status', 'route', 'chat', 'amend', 'draft', 'query', 'concepts', 'expense', 'rewrite', 'reminder'].includes(task) || typeof prompt !== 'string' || prompt.length > (task === 'expense' ? 8 * 1024 * 1024 : 4000) ||
          (task !== 'status' && !prompt.trim())) return { error: 'Solicitud no válida.' }
      if (task === 'concepts' && prompt.length > 180) return { error: 'Escribe un concepto de hasta 180 caracteres.' }
      if (existing || load() >= (task === 'status' ? 4 : 3)) return busy
      const controller = new AbortController()
      // The next document may reuse the same key before this child exits.
      // Cleanup must remove this exact request, never its replacement.
      const job = { contents, id, key, controller }
      jobs.add(job)
      try {
        const response = await run(executable, { task, prompt }, controller.signal)
        if (authorized(event) && !controller.signal.aborted) {
          if (task !== 'concepts') return response
          const terms = response?.terms
          if (!Array.isArray(terms) || terms.length > 5 || !terms.every(term =>
            text(term, 60) && term.length >= 3 && /^[a-záéíóúüñ]+(?: [a-záéíóúüñ]+){0,3}$/u.test(term))) {
            return { error: 'No se pudieron obtener términos de búsqueda.' }
          }
          return { terms }
        }
      } catch {
        if (!controller.signal.aborted) return { error: 'El asistente local no pudo completar la solicitud. Vuelve a intentarlo.' }
      } finally {
        jobs.delete(job)
      }
      return cancelled
    })
  }
  return { attach, stop }
}
