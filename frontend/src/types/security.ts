export interface SecurityView {
  method: 'macos' | 'pin' | 'password'
  onStartup: boolean
  autoLock: boolean
  minutes: number
  onSystemLock: boolean
  touchID: boolean
  revision: number
}

export type SecurityChange = Omit<SecurityView, 'touchID'> & { secret?: string }

export interface SecurityBridge {
  get: () => Promise<SecurityView>
  save: (input: SecurityChange) => Promise<SecurityView>
  lock: () => Promise<void>
  onChange: (listener: (state: SecurityView) => void) => () => void
  onLock: (listener: () => void) => () => void
}
