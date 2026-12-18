// Only the main process can grant access. A screen lock or sleep invalidates
// even an authentication request that is still in the macOS dialog.
export function createAccess({ authenticate, open, close, changed, minutes }) {
  let state = 'locked'
  let generation = 0
  let pending = false
  let lastInput = 0
  let lastTick = 0
  let timer

  function setState(next) {
    state = next
    changed(next)
  }

  function lock() {
    const stop = state === 'open' || state === 'opening'
    generation++
    clearTimeout(timer)
    try { setState('locked') } finally { if (stop) close() }
  }

  function rememberInput() {
    lastInput = Date.now()
    lastTick = performance.now()
  }

  function remainingTime() {
    // A wall-clock correction must not extend an unlocked session. Keep
    // checking wall time too, since the monotonic clock can pause on sleep.
    const elapsed = Math.max(Date.now() - lastInput, performance.now() - lastTick)
    return Math.ceil(minutes * 60_000 - elapsed)
  }

  function armTimer() {
    clearTimeout(timer)
    const remaining = remainingTime()
    if (remaining <= 0) lock()
    else timer = setTimeout(armTimer, remaining)
  }

  function activity() {
    if (state !== 'open') return false
    if (remainingTime() <= 0) {
      lock()
      return false
    }
    // The existing timer checks the new deadline, even during mouse moves.
    rememberInput()
    return true
  }

  async function unlock() {
    if (pending || state === 'open' || state === 'opening') return
    const attempt = ++generation
    pending = true
    setState('authenticating')
    try {
      await authenticate()
    } catch {
      if (attempt === generation) setState('cancelled')
      return
    } finally {
      pending = false
    }
    if (attempt !== generation) return
    try {
      setState('opening')
      await open(() => attempt === generation)
      if (attempt !== generation) return
      rememberInput()
      setState('open')
      if (attempt === generation) armTimer()
    } catch (error) {
      if (attempt !== generation) return
      console.error('Error al abrir los servicios locales:', error.message)
      try { setState('error') } finally { close() }
    }
  }

  return {
    get state() { return state },
    get minutes() { return minutes },
    setMinutes(value) {
      minutes = value
      if (state === 'open') armTimer()
    },
    unlock, lock, activity,
  }
}
