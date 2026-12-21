import { z } from 'zod'

export const financeTopics = {
  cash: 'Previsión de tesorería', risk: 'Riesgo de impago', profit: 'Rentabilidad operativa',
  customers: 'Concentración de clientes', suppliers: 'Gastos por proveedor',
  checks: 'Anomalías y posibles duplicados', annual: 'Comparativa anual', entry: 'Explicar un asiento',
}
export type FinanceTopic = keyof typeof financeTopics
export type FinanceQuery = { topic: FinanceTopic; year?: number; days?: number; sequence?: number }

const yearTopics = ['profit', 'customers', 'suppliers', 'checks', 'annual'] as const
export const financeFilters = z.discriminatedUnion('topic', [
  z.object({ topic: z.enum(yearTopics), year: z.number().int().min(1901).optional() }).strict(),
  z.object({ topic: z.literal('cash'), days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional() }).strict(),
  z.object({ topic: z.literal('risk') }).strict(),
  z.object({ topic: z.literal('entry'), sequence: z.number().int().positive().safe().optional() }).strict(),
])
