const { ipcRenderer } = require('electron')

window.addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('form')
  const credential = document.querySelector('#credential')
  const label = document.querySelector('label')
  const input = document.querySelector('#secret')
  const submit = document.querySelector('button[type=submit]')
  const recovery = document.querySelector('#recovery')
  const status = document.querySelector('#status')
  let countdown
  let method = 'macos'
  const messages = {
    locked: 'Desbloquea la aplicación para acceder a tus datos.',
    authenticating: 'Verificando tu identidad…',
    cancelled: 'La aplicación sigue bloqueada. Puedes volver a intentarlo.',
    opening: 'Abriendo tus datos…',
    open: '',
    error: 'No se pudieron iniciar los servicios locales. Comprueba que no haya otra copia abierta y vuelve a intentarlo.',
  }

  function clearSecret() {
    clearTimeout(countdown)
    input.value = ''
    input.removeAttribute('aria-invalid')
  }

  function request(payload) {
    clearSecret()
    submit.disabled = recovery.disabled = input.disabled = true
    ipcRenderer.send('lock:request', payload)
  }

  function validSecret(secret) {
    if (method === 'pin') return /^[0-9]{6,12}$/.test(secret)
    // HTML maxlength counts UTF-16 units. A password may contain astral characters.
    if (secret.length > 256 || !secret.trim()) return false
    const length = Array.from(secret).length
    return length >= 10 && length <= 128
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (submit.disabled) return
    if (method === 'macos') return request({ action: 'macos' })
    const secret = input.value
    if (!validSecret(secret)) {
      status.textContent = method === 'pin'
        ? 'Introduce un PIN de 6 a 12 dígitos.'
        : 'Usa de 10 a 128 caracteres e incluye al menos uno que no sea un espacio.'
      input.setAttribute('aria-invalid', 'true')
      input.select()
      return
    }
    request({ action: 'secret', secret })
  })
  recovery.addEventListener('click', () => request({ action: 'macos' }))
  window.addEventListener('pagehide', clearSecret)

  ipcRenderer.on('lock:state', (_event, state, touchID, details = {}) => {
    // The lock page stays beneath the workspace. Electron still hit-tests
    // its drag regions, so release the title bar before attaching the tabs.
    document.body.toggleAttribute('data-draggable', state !== 'opening' && state !== 'open')
    clearSecret()
    method = details.method ?? 'macos'
    const native = method === 'macos'
    const busy = state === 'authenticating' || state === 'opening' || state === 'open'
    credential.hidden = recovery.hidden = native
    recovery.disabled = native || busy
    label.textContent = method === 'pin' ? 'PIN de Facturamas' : 'Contraseña de Facturamas'
    input.inputMode = method === 'pin' ? 'numeric' : 'text'
    status.textContent = details.message || (messages[state] ?? messages.locked)
    const nativeTitle = touchID ? 'Desbloquear con Touch ID' : 'Desbloquear con macOS'
    const submitTitle = native ? nativeTitle : 'Desbloquear'
    recovery.textContent = touchID ? 'Usar Touch ID o la contraseña del Mac' : 'Usar la contraseña del Mac'

    // The main process enforces the delay. macOS remains available for recovery.
    const deadline = Date.now() + (details.retryAfter || 0) * 1000
    function render() {
      const seconds = Math.ceil((deadline - Date.now()) / 1000)
      const waiting = !native && !busy && seconds > 0
      submit.disabled = busy || waiting
      input.disabled = native || submit.disabled
      submit.textContent = waiting ? `Reintentar en ${seconds} s` : submitTitle
      if (waiting) countdown = setTimeout(render, 1000)
      else if (!busy) (native ? submit : input).focus()
    }
    render()
  })
})
