import { expect, test } from 'vitest'
import { blank, reduceTabs, start, type Action } from './tabs'

const run = (...actions: Action[]) => actions.reduce(reduceTabs, start('/dashboard'))
const invoices: Action = { type: 'open', path: '/invoices' }
const clients: Action = { type: 'open', path: '/clients' }

test('changing views preserves drafts and focuses the existing view', () => {
  const state = run(clients, { type: 'report', id: 2, dirty: true }, invoices, clients)
  expect(state.tabs).toHaveLength(3)
  expect(state.active).toBe(2)
  expect(state.tabs[1].dirty).toBe(true)
})
test('new tab uses the empty slot and permits duplicate views', () => {
  const state = run(invoices, { type: 'open', path: blank }, invoices)
  expect(state.tabs.map(tab => tab.path)).toEqual(['/dashboard', '/invoices', '/invoices'])
  expect(state.active).toBe(3)
})
test('closing a tab removes its history and closing the last one opens the launcher', () => {
  const state = run(invoices, clients, { type: 'back' }, { type: 'close', id: 3 }, { type: 'forward' })
  expect(state.active).toBe(2)
  expect(state.forward).toEqual([])
  expect(run({ type: 'close', id: 1 }).tabs[0].path).toBe(blank)
})
test('saving a document replaces its own tab without changing another draft', () => {
  const state = run(invoices, { type: 'open', path: '/invoices/new' }, clients,
    { type: 'report', id: 4, dirty: true }, { type: 'replace', id: 3, path: '/invoices/42' })
  expect(state.active).toBe(4)
  expect(state.tabs[3].dirty).toBe(true)
  expect(state.tabs[2].path).toBe('/invoices/42')
})
test('reordering keeps the selected tab and its navigation history', () => {
  const state = run(invoices, clients, { type: 'move', id: 3, to: 1 })
  expect(state.tabs.map(tab => tab.id)).toEqual([3, 1, 2])
  expect(state.active).toBe(3)
  expect(reduceTabs(state, { type: 'back' }).active).toBe(2)
})

test('closing right follows the visible order and preserves the active draft and valid history', () => {
  const state = run(invoices, clients, { type: 'report', id: 3, dirty: true },
    invoices, { type: 'select', id: 1 }, { type: 'back' }, { type: 'back' },
    { type: 'move', id: 3, to: 1 }, { type: 'closeRight', id: 1 })
  expect(state.tabs.map(tab => tab.id)).toEqual([3, 1])
  expect(state.active).toBe(3)
  expect(state.tabs[0].dirty).toBe(true)
  expect(state.back).toEqual([1])
  expect(state.forward).toEqual([1])
})

test('closing right selects the anchor when the active tab is removed', () => {
  const state = run(invoices, clients, { type: 'open', path: '/settings' },
    { type: 'move', id: 3, to: 1 }, { type: 'closeRight', id: 1 })
  expect(state.tabs.map(tab => tab.id)).toEqual([3, 1])
  expect(state.active).toBe(1)
  expect(state.back).not.toContain(2)
  expect(state.back).not.toContain(4)
})

test('closing all replaces even an existing launcher with a fresh one and clears both histories', () => {
  const before = run(invoices, clients, { type: 'open', path: blank }, { type: 'back' })
  const state = reduceTabs(before, { type: 'closeAll', id: 2 })
  expect(state.tabs).toEqual([{ id: before.next, path: blank }])
  expect(state.active).toBe(before.next)
  expect(state.next).toBe(before.next + 1)
  expect(state.back).toEqual([])
  expect(state.forward).toEqual([])
})

test('bulk close actions ignore an anchor that is no longer open', () => {
  const state = run(invoices, clients, { type: 'close', id: 2 })
  expect(reduceTabs(state, { type: 'closeRight', id: 2 })).toEqual(state)
  expect(reduceTabs(state, { type: 'closeAll', id: 2 })).toEqual(state)
})

test('returning to a filtered list prefers the last copy and never steals focus after a background save', () => {
  const secondList: Action = { type: 'open', path: '/clients', duplicate: true }
  const edit: Action = { type: 'open', path: '/clients/abc/edit' }
  const saved: Action = { type: 'return', path: '/clients', id: 4 }
  expect(run(clients, secondList, edit, saved).active).toBe(3)
  expect(run(clients, secondList, edit, invoices, saved).active).toBe(5)
})
