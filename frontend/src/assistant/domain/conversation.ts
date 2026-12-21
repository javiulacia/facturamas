import type { Invoice } from '../../types'
import type { DraftKind, Proposal } from './documents'
import type { Lookup, QuarterContext } from './lookup'
import type { ReportAnswer } from './sales'

export type Exchange = { user: string; assistant: string }
export type Focus = DraftKind | 'query' | 'accounting' | 'lookup'
export type TaskContext = {
  draft?: DraftKind
  missing?: ('cliente' | 'concepto' | 'horas' | 'precio')[]
  customer?: 'unverified' | 'selected'
  search?: 'none' | 'one' | 'many'
}
export type Search = { term: string; outcome: NonNullable<TaskContext['search']>; assign: boolean }

export type Work = {
  recent?: Exchange[]
  focus?: Focus
  report?: ReportAnswer
  taxId?: string
  undo?: Proposal
  proposal?: Proposal
  search?: Search
  quarter?: QuarterContext
  pendingList?: 'bank' | 'expense' | 'budgets'
}
export type Reply =
  | { type: 'message'; text: string; reset?: boolean }
  | { type: 'recap'; text: string }
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup; search?: Search; applied?: Proposal; quarter?: QuarterContext; pendingList?: Work['pendingList']; retainReport?: boolean }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'undo' }
  | { type: 'client-change'; cliente: string; sourceTaxId?: string }
  | Proposal
