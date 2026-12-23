const { contextBridge, ipcRenderer } = require('electron')

async function securityRequest(action, input) {
  const result = await ipcRenderer.invoke('security:settings', action, input)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

async function documentsRequest(action, profileId, input) {
  const result = await ipcRenderer.invoke('documents:expenses', action, profileId, input)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

function subscribe(channel, listener) {
  const receive = (_event, data) => listener(data)
  ipcRenderer.on(channel, receive)
  return () => ipcRenderer.removeListener(channel, receive)
}

contextBridge.exposeInMainWorld('invoicesDesktop', {
  platform: 'desktop',
  os: process.platform,
  nativeCommands: true,
  hacienda: {
    inspect: id => ipcRenderer.invoke('hacienda:identity', 'inspect', id),
    select: (id, revision) => ipcRenderer.invoke('hacienda:identity', 'select', id, revision),
    import: (id, revision) => ipcRenderer.invoke('hacienda:identity', 'import', id, revision),
    check: (id, revision) => ipcRenderer.invoke('hacienda:identity', 'check', id, revision),
    unlink: (id, revision) => ipcRenderer.invoke('hacienda:identity', 'unlink', id, revision),
    leave: () => ipcRenderer.send('hacienda:leave'),
  },
  assistantWorkspace: active => ipcRenderer.send('assistant:workspace', active === true),
  assistant: (id, key, task, prompt) => ipcRenderer.invoke('assistant:local', id, key, task, prompt),
  async assistantTurn(profile, session, key, prompt, history, onPartial, focus, context) {
    const receive = (_event, target, conversation, turn, text) => {
      if (target === profile && conversation === session && turn === key) onPartial(text)
    }
    ipcRenderer.on('assistant:partial', receive)
    try { return await ipcRenderer.invoke('assistant:turn', profile, session, key, prompt, history, focus, context) }
    finally { ipcRenderer.removeListener('assistant:partial', receive) }
  },
  assistantClose: (profile, session) => ipcRenderer.send('assistant:close', profile, session),
  security: {
    get: () => securityRequest('get'),
    save: input => securityRequest('save', input),
    lock: () => securityRequest('lock'),
    onChange: listener => subscribe('security:changed', listener),
    onLock: listener => subscribe('security:locked', listener),
  },
  documents: {
    get: id => documentsRequest('get', id),
    choose: (id, destination) => documentsRequest('choose', id, destination),
    save: (id, input) => documentsRequest('save', id, input),
    reveal: id => documentsRequest('reveal', id),
    copy: (id, expenseId) => documentsRequest('copy', id, expenseId),
  },
  backups: {
    status: (id, refresh) => ipcRenderer.invoke('backups:icloud', refresh ? 'refresh' : 'get', id),
    choose: id => ipcRenderer.invoke('backups:icloud', 'choose', id),
    save: (id, config, selection) => ipcRenderer.invoke('backups:icloud', 'save', id, config, selection),
    run: id => ipcRenderer.invoke('backups:icloud', 'run', id),
  },
})

ipcRenderer.on('facturamas:unlocked', () => window.dispatchEvent(new Event('facturamas:unlocked')))

// Keep IPC in the isolated preload. The page receives a command name only.
ipcRenderer.on('facturamas:command', (_event, command) => {
  window.dispatchEvent(new CustomEvent('facturamas:command', { detail: command }))
})
