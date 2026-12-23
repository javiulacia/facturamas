/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_APP_VERSION?: string
  readonly VITE_VERSION_URL?: string
  readonly VITE_MAC_APP_STORE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window {
  invoicesDesktop?: {
    platform: 'desktop'
    os: 'darwin'
    nativeCommands: boolean
    assistantWorkspace?: (active: boolean) => void
    assistant?: import('./assistant/native').Bridge
    assistantTurn?: import('./assistant/native').TurnBridge
    assistantClose?: (profile: string, session: string) => void
    backups?: import('./types/backup').CloudBackups
    documents?: import('./types/documents').DocumentBridge
    security?: import('./types/security').SecurityBridge
    hacienda?: import('./hacienda/identity').HaciendaBridge
  }
}
