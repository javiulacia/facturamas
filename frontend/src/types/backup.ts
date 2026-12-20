export interface BackupConfig {
  enabled: boolean
  frequency: 'daily' | 'weekly' | 'monthly'
  time: string
  weekday: number
  day: number
  folder: string
}

export interface BackupState extends BackupConfig {
  running: boolean
  nextRun: number | null
  lastSuccess: number | null
  lastFile: string | null
  error: string | null
}

type Result = { state: BackupState; available: boolean } | { error: string }

export interface CloudBackups {
  status: (id: string, refresh?: boolean) => Promise<Result>
  choose: (id: string) => Promise<{ folder: string | null; selection?: string } | { error: string }>
  save: (id: string, config: BackupConfig, selection?: string) => Promise<Result>
  run: (id: string) => Promise<Result>
}
