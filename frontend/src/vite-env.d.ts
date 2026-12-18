/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_VERSION_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window {
  invoicesDesktop?: {
    platform: 'desktop'
    os: string
    nativeCommands: boolean
    backups?: import('./types/backup').CloudBackups
  }
}
