import { execFile } from 'node:child_process'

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

export function createAssistant({ origin, current, executable, run = runAssistant }) {
  const jobs = new Map()
  function stop() {
    for (const controller of jobs.values()) controller.abort()
    jobs.clear()
  }
  function attach(contents) {
    contents.ipc.handle('assistant:local', async (event, id, key, task, prompt) => {
      function authorized() {
        return current() === contents && !contents.isDestroyed() &&
          event.senderFrame === contents.mainFrame && new URL(contents.getURL()).origin === origin
      }
      if (!authorized() || typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) ||
          typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) return { error: 'Sesión no válida.' }
      const job = id + ':' + key
      if (task === 'cancel') {
        jobs.get(job)?.abort()
        return {}
      }
      if (!['status', 'route', 'chat', 'draft', 'query', 'expense', 'rewrite', 'reminder'].includes(task) || typeof prompt !== 'string' || prompt.length > (task === 'expense' ? 8 * 1024 * 1024 : 4000) ||
          (task !== 'status' && !prompt.trim())) return { error: 'Solicitud no válida.' }
      if (jobs.has(job) || jobs.size >= (task === 'status' ? 4 : 3)) return { error: 'Espera a que termine la solicitud anterior.' }
      const controller = new AbortController()
      jobs.set(job, controller)
      try {
        const response = await run(executable, { task, prompt }, controller.signal)
        if (authorized() && !controller.signal.aborted) return response
      } catch {
        if (!controller.signal.aborted) return { error: 'El asistente local no pudo completar la solicitud. Vuelve a intentarlo.' }
      } finally {
        if (jobs.get(job) === controller) jobs.delete(job)
      }
      return { error: 'Solicitud cancelada.' }
    })
  }
  return { attach, stop }
}
