import { randomUUID } from 'node:crypto'
import fs from 'node:fs'

const defaults = {
  enabled: false, frequency: 'daily', time: '20:00', weekday: 1, day: 1, folder: 'Facturamas',
}
const initial = { ...defaults, nextRun: null, lastSuccess: null, lastFile: null, error: null }
const retryDelay = 15 * 60_000
const invalidSchedule = 'No se pudo leer la programación de este perfil. Vuelve a configurarla y guárdala.'
const saveError = 'No se pudo guardar la programación de copias de seguridad.'

function validateId(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw Error('Perfil no válido.')
}

function validateConfig(config) {
  if (!config || typeof config.enabled !== 'boolean' ||
      !['daily', 'weekly', 'monthly'].includes(config.frequency) ||
      typeof config.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(config.time) ||
      !Number.isInteger(config.weekday) || config.weekday < 0 || config.weekday > 6 ||
      !Number.isInteger(config.day) || config.day < 1 || config.day > 31) {
    throw Error('Revisa la frecuencia, el día y la hora de la copia.')
  }
  const { folder } = config
  if (typeof folder !== 'string' || /[\\\x00-\x1f]/.test(folder) ||
      (folder && folder.split('/').some(part => !part.trim() || part === '.' || part === '..'))) {
    throw Error('Elige una carpeta dentro de iCloud Drive.')
  }
}

// Construct local calendar dates rather than adding 24 hours across DST.
function nextOccurrence(config, after) {
  const date = new Date(after)
  const y = date.getFullYear(), m = date.getMonth(), d = date.getDate()
  const [hour, minute] = config.time.split(':').map(Number)
  if (config.frequency === 'monthly') {
    const monthly = month => {
      const last = new Date(y, month + 1, 0).getDate()
      return new Date(y, month, Math.min(config.day, last), hour, minute).getTime()
    }
    const candidate = monthly(m)
    return candidate > after ? candidate : monthly(m + 1)
  }
  const weekly = config.frequency === 'weekly'
  const day = d + (weekly ? (config.weekday - date.getDay() + 7) % 7 : 0)
  const candidate = new Date(y, m, day, hour, minute).getTime()
  return candidate > after ? candidate : new Date(y, m, day + (weekly ? 7 : 1), hour, minute).getTime()
}

function validDate(value) {
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime())
}

function readSchedules(file, invalid) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error()
    for (const [id, entry] of Object.entries(data)) {
      try {
        validateId(id)
        validateConfig(entry)
        if (entry.enabled ? !validDate(entry.nextRun) : entry.nextRun !== null) throw Error()
        if (entry.lastSuccess != null && !validDate(entry.lastSuccess)) throw Error()
        if (entry.lastFile != null && typeof entry.lastFile !== 'string') throw Error()
        if (entry.error != null && typeof entry.error !== 'string') throw Error()
      } catch {
        // Keep this entry untouched on disk until the user resets it. Other
        // profiles must keep running even when one schedule is damaged.
        invalid.add(id)
      }
    }
    return data
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw Error('No se pudo leer la programación de copias de seguridad.')
  }
}

// This local file holds the schedule and its optional macOS directory grant. A crash
// must leave either the previous complete schedule or the new one on disk.
function persist(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(tmp, file)
  } catch (error) {
    if (error.code !== 'EEXIST') {
      try { fs.unlinkSync(tmp) } catch { /* No temporary file to remove. */ }
    }
    throw Error(saveError)
  }
}

export function createBackupScheduler({ file, writeBackup, now = Date.now }) {
  const pending = new Map()
  const retries = new Map()
  const invalid = new Set()
  const unsaved = new Set()
  let schedules
  let active = false
  let scanning = false
  let timer

  function get(id) {
    validateId(id)
    schedules ??= readSchedules(file, invalid)
    if (invalid.has(id)) return { ...initial, running: false, error: invalidSchedule }
    // Never return the persistent sandbox authorization to the renderer.
    const { bookmark: _bookmark, ...entry } = schedules[id] ?? initial
    const error = entry.error || (unsaved.has(id) ? saveError : null)
    return { ...entry, error, running: pending.has(id) }
  }

  // An export may succeed even while the local preferences disk is full.
  // Retry only the metadata write, without uploading the same snapshot again.
  function flush() {
    if (!unsaved.size) return
    try {
      persist(file, schedules)
      unsaved.clear()
    } catch { /* get() reports the unsaved state until the next successful write. */ }
  }

  function dueAt(id) {
    if (invalid.has(id)) return Infinity
    const entry = schedules[id]
    if (!entry.enabled || pending.has(id)) return Infinity
    return Math.max(entry.nextRun, retries.get(id) ?? 0)
  }

  function armTimer() {
    clearTimeout(timer)
    if (!active || scanning) return
    let due = Infinity
    for (const id of Object.keys(schedules)) due = Math.min(due, dueAt(id))
    if (due === Infinity && !unsaved.size) return
    // Recheck the wall clock periodically, including after clock changes.
    timer = setTimeout(scan, Math.max(0, Math.min(due - now(), 60_000)))
    timer.unref?.()
  }

  function bookmarkFor(id) {
    validateId(id)
    if (!invalid.has(id)) return schedules?.[id]?.bookmark
  }

  function save(id, config, bookmark) {
    const previous = get(id)
    if (previous.running) throw Error('Espera a que termine la copia en curso.')
    validateConfig(config)
    if (Object.keys(config).some(key => !Object.hasOwn(defaults, key))) throw Error('Opción de copia no válida.')
    const unchanged = previous.enabled && previous.time === config.time && previous.frequency === config.frequency &&
      (config.frequency !== 'weekly' || previous.weekday === config.weekday) &&
      (config.frequency !== 'monthly' || previous.day === config.day)
    // Fixing the destination of a failed backup must not skip the overdue job.
    const nextRun = !config.enabled ? null : unchanged ? previous.nextRun : nextOccurrence(config, now())
    const entry = { ...config, nextRun, lastSuccess: previous.lastSuccess, lastFile: previous.lastFile, error: null }
    if (bookmark) entry.bookmark = bookmark
    persist(file, { ...schedules, [id]: entry })
    schedules[id] = entry
    invalid.delete(id)
    unsaved.clear()
    retries.delete(id)
    armTimer()
    return get(id)
  }

  async function perform(id) {
    if (!active) return
    const entry = { ...(schedules[id] ?? initial) }
    const started = now()
    try {
      const filename = await writeBackup(id, entry.folder, entry.bookmark)
      if (!filename || typeof filename !== 'string') throw Error('No se pudo crear el archivo de copia.')
      entry.lastFile = filename
      entry.lastSuccess = now()
      entry.error = null
      retries.delete(id)
      // One fresh snapshot covers all missed occurrences. A manual copy made
      // early leaves the scheduled time alone, even if the write runs long.
      if (entry.enabled && entry.nextRun <= started) {
        entry.nextRun = nextOccurrence(entry, Math.max(started, entry.lastSuccess))
      }
    } catch (error) {
      // The Mac lock aborts active transfers. Keep that deadline intact so
      // the next unlock retries immediately rather than waiting 15 minutes.
      if (!active) return
      entry.error = error?.message || 'No se pudo crear la copia de seguridad.'
      if (entry.enabled && entry.nextRun <= started) retries.set(id, now() + retryDelay)
    }
    schedules[id] = entry
    unsaved.add(id)
    flush()
  }

  async function runNow(id) {
    if (!active) throw Error('Desbloquea Facturamas para crear la copia.')
    const { running } = get(id)
    if (invalid.has(id)) throw Error(invalidSchedule)
    if (!running) {
      const job = Promise.resolve().then(() => perform(id)).finally(() => {
        pending.delete(id)
        armTimer()
      })
      pending.set(id, job)
    }
    await pending.get(id)
    return get(id)
  }

  async function scan() {
    if (!active || scanning) return
    scanning = true
    try {
      flush()
      // Serialize automatic exports so large snapshots do not stack in memory.
      for (const id of Object.keys(schedules)) {
        if (!active) break
        if (dueAt(id) <= now()) await runNow(id)
      }
    } finally {
      scanning = false
      armTimer()
    }
  }

  async function start() {
    schedules ??= readSchedules(file, invalid)
    active = true
    return scan()
  }

  function stop() {
    active = false
    clearTimeout(timer)
    retries.clear()
    return Promise.allSettled(pending.values()).finally(flush)
  }

  return { start, stop, get, save, runNow, bookmarkFor }
}
