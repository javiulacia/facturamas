const { ipcRenderer } = require('electron')

window.addEventListener('DOMContentLoaded', () => {
  const button = document.querySelector('button')
  const messages = {
    locked: 'Desbloquea la aplicación para acceder a tus datos.',
    authenticating: 'Confirma tu identidad en el diálogo de macOS.',
    cancelled: 'La aplicación sigue bloqueada. Puedes volver a intentarlo.',
    opening: 'Abriendo tus datos…',
    error: 'No se pudieron iniciar los servicios locales. Comprueba que no haya otra copia abierta y vuelve a intentarlo.',
  }
  ipcRenderer.on('lock:state', (_event, state, touchID) => {
    // The lock page stays beneath the workspace. Electron still hit-tests
    // its drag regions, so release the title bar before attaching the tabs.
    document.body.toggleAttribute('data-draggable', state !== 'opening' && state !== 'open')
    document.querySelector('[role=status]').textContent = messages[state] || messages.locked
    button.disabled = state === 'authenticating' || state === 'opening'
    button.textContent = touchID ? 'Desbloquear con Touch ID' : 'Desbloquear con macOS'
    if (!button.disabled) button.focus()
  })
  button.addEventListener('click', () => ipcRenderer.send('lock:request'))
})
