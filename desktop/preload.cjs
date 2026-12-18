const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('invoicesDesktop', {
  platform: 'desktop',
  os: process.platform,
  nativeCommands: true,
  ...(process.platform === 'darwin' && {
    backups: {
      status: (id, refresh) => ipcRenderer.invoke('backups:icloud', refresh ? 'refresh' : 'get', id),
      choose: id => ipcRenderer.invoke('backups:icloud', 'choose', id),
      save: (id, config) => ipcRenderer.invoke('backups:icloud', 'save', id, config),
      run: id => ipcRenderer.invoke('backups:icloud', 'run', id),
    },
  }),
})

// Keep IPC in the isolated preload. The page receives a command name only.
ipcRenderer.on('facturamas:command', (_event, command) => {
  window.dispatchEvent(new CustomEvent('facturamas:command', { detail: command }))
})
