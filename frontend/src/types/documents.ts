export type DocumentDestination = 'local' | 'icloud'

export interface DocumentSettingsView {
  destination: DocumentDestination
  folder: string
  defaultFolders: Record<DocumentDestination, string>
  custom: boolean
  cloudAvailable: boolean
  requiresSelection: boolean
  revision: number
}

export interface DocumentBridge {
  get: (profileId: string) => Promise<DocumentSettingsView>
  choose: (profileId: string, destination: DocumentDestination) => Promise<{ selection: string, folder: string } | null>
  save: (profileId: string, input: { destination: DocumentDestination, revision: number, selection?: string }) => Promise<DocumentSettingsView>
  reveal: (profileId: string) => Promise<void>
  copy: (profileId: string, expenseId: string) => Promise<void>
}
