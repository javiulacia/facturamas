import type { AssistantDraft, AssistantMode } from '../assistant/model'

type TabInput = { draft?: AssistantDraft; mode?: AssistantMode }
export type Tab = { id: number; path: string; input?: TabInput; dirty?: boolean; number?: string }
export type Workspace = {
  tabs: Tab[]
  active: number
  next: number
  back: number[]
  forward: number[]
}
export const blank = '/new-tab'

export function start(path: string): Workspace {
  return { tabs: [{ id: 1, path }], active: 1, next: 2, back: [], forward: [] }
}

export type Action =
  | { type: 'open'; path: string; duplicate?: boolean; input?: TabInput }
  | { type: 'select' | 'close' | 'only'; id: number }
  | { type: 'replace' | 'return'; id: number; path: string }
  | { type: 'report'; id: number; dirty: boolean; number?: string }
  | { type: 'move'; id: number; to: number }
  | { type: 'back' | 'forward' }

function select(state: Workspace, id: number) {
  if (state.active === id || !state.tabs.some(tab => tab.id === id)) return state
  return { ...state, active: id, back: [...state.back.slice(-99), state.active], forward: [] }
}

export function reduceTabs(state: Workspace, action: Action): Workspace {
  const { active, tabs, next } = state
  switch (action.type) {
    case 'open': {
      const current = tabs.find(tab => tab.id === active)!
      if (!action.input && current.path === blank && action.path !== blank) {
        return reduceTabs(state, { type: 'replace', id: active, path: action.path })
      }
      if (!action.input && !action.duplicate && action.path !== blank) {
        const match = tabs.find(tab => tab.path === action.path)
        if (match) return select(state, match.id)
      }
      return select({ ...state, tabs: [...tabs, { id: next, path: action.path, input: action.input }], next: next + 1 }, next)
    }
    case 'select':
      return select(state, action.id)
    case 'return': {
      // When there are several filtered copies, return to the last one visited.
      const lists = tabs.filter(tab => tab.path === action.path)
      const match = lists.reduce<Tab | undefined>((latest, tab) =>
        !latest || state.back.lastIndexOf(tab.id) > state.back.lastIndexOf(latest.id) ? tab : latest, undefined)
      if (!match) return reduceTabs(state, { ...action, type: 'replace' })
      const closed = reduceTabs(state, { type: 'close', id: action.id })
      return active === action.id ? select(closed, match.id) : closed
    }
    case 'replace':
      return { ...state, tabs: tabs.map(tab => tab.id === action.id ? { id: tab.id, path: action.path } : tab) }
    case 'report':
      return { ...state, tabs: tabs.map(tab => tab.id === action.id ? { ...tab, dirty: action.dirty, number: action.number } : tab) }
    case 'only':
      return { ...state, active: action.id, tabs: tabs.filter(tab => tab.id === action.id), back: [], forward: [] }
    case 'close': {
      const index = tabs.findIndex(tab => tab.id === action.id)
      if (index < 0) return state
      const keep = tabs.filter(tab => tab.id !== action.id)
      if (!keep.length) return { ...start(blank), tabs: [{ id: next, path: blank }], active: next, next: next + 1 }
      const back = state.back.filter(id => id !== action.id)
      const forward = state.forward.filter(id => id !== action.id)
      const newActive = active === action.id ? back.pop() ?? keep[Math.min(index, keep.length - 1)].id : active
      return { ...state, tabs: keep, active: newActive, back, forward }
    }
    case 'back':
    case 'forward': {
      const history = state[action.type]
      if (!history.length) return state
      const opposite = action.type === 'back' ? 'forward' : 'back'
      return { ...state, active: history[history.length - 1], [action.type]: history.slice(0, -1), [opposite]: [...state[opposite], active] }
    }
    case 'move': {
      const from = tabs.findIndex(tab => tab.id === action.id)
      const to = tabs.findIndex(tab => tab.id === action.to)
      if (from < 0 || to < 0 || from === to) return state
      const sorted = tabs.slice()
      sorted.splice(to, 0, ...sorted.splice(from, 1))
      return { ...state, tabs: sorted }
    }
  }
}
