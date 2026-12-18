/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_APP_VERSION?: string
  readonly VITE_VERSION_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window {
  invoicesDesktop?: {
    platform: 'desktop'
    os: 'darwin'
    nativeCommands: boolean
    backups?: import('./types/backup').CloudBackups
  }
}
