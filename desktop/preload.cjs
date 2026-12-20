const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('invoicesDesktop', {
  platform: 'desktop',
  os: process.platform,
  nativeCommands: true,
  assistantWorkspace: active => ipcRenderer.send('assistant:workspace', active === true),
  assistant: (id, key, task, prompt) => ipcRenderer.invoke('assistant:local', id, key, task, prompt),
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
