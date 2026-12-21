import type { FinanceTopic } from './finance'
import type { Invoice } from '../../types'
import type { DraftKind, Proposal } from './documents'
import type { Lookup, QuarterContext } from './lookup'
import type { ReportAnswer } from './sales'

export type Exchange = { user: string; assistant: string }
export type Focus = DraftKind | 'query' | 'accounting' | 'lookup'
export const references = ['draft', 'sales', 'quarter', 'customers', 'bank', 'expense', 'budgets', 'finance'] as const
export type Reference = typeof references[number]
type List = Extract<Reference, 'bank' | 'expense' | 'budgets'>
export type TaskContext = {
  finance?: FinanceTopic
  tasks?: Reference[]
  active?: Reference
  pending?: 'task' | 'question' | 'customer'
  draft?: DraftKind
  missing?: ('cliente' | 'concepto' | 'horas' | 'precio')[]
  customer?: 'unverified' | 'selected'
  search?: 'none' | 'one' | 'many'
}
export type Search = { term: string; outcome: NonNullable<TaskContext['search']>; assign: boolean }

export type Work = {
  recent?: Exchange[]
  focus?: Focus
  // Only metadata survives a task switch. Never retain report rows for reuse.
  report?: Pick<ReportAnswer, 'reference' | 'metric' | 'filters'> & { taxId?: string }
  active?: Reference
  lists?: List[]
  pending?: TaskContext['pending']
  selection?: string
  change?: { cliente: string; sourceTaxId?: string }
  taxId?: string
  undo?: Proposal
  older?: Proposal[]
  proposal?: Proposal
  search?: Search
  finance?: FinanceTopic
  quarter?: QuarterContext
  pendingList?: List
}
export type Reply =
  | { type: 'message'; text: string; reset?: boolean }
  | { type: 'resume'; target?: Reference; text: string }
  | { type: 'recap'; text: string }
  | { type: 'calendar'; question: string }
  | { type: 'repeat'; question: string; sources: Invoice[] }
  | { type: 'lookup'; question: string; result: Lookup; finance?: FinanceTopic; search?: Search; applied?: Proposal; quarter?: QuarterContext; pendingList?: Work['pendingList']; retainReport?: boolean }
  | { type: 'report'; report: ReportAnswer }
  | { type: 'undo' }
  | { type: 'client-change'; cliente: string; sourceTaxId?: string }
  | Proposal
