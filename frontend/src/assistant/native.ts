import { z } from 'zod'
import { references, type Exchange, type Focus, type TaskContext } from './domain/conversation'

export type Task = 'status' | 'route' | 'chat' | 'amend' | 'draft' | 'query' | 'concepts' | 'expense' | 'rewrite' | 'reminder'
export type Bridge = (profile: string, key: string, task: Task | 'cancel', prompt: string) => Promise<unknown>

export async function request<T>(id: string, task: Task, prompt: string, schema: z.ZodType<T>, signal: AbortSignal) {
  const bridge = window.invoicesDesktop?.assistant
  if (!bridge) throw Error('Se necesita Facturamas para macOS.')
  const key = crypto.randomUUID()
  const cancel = () => { void bridge(id, key, 'cancel', '').catch(() => {}) }
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await bridge(id, key, task, prompt)
    signal.throwIfAborted()
    const failure = z.object({ error: z.string() }).safeParse(result)
    if (failure.success) throw Error(failure.data.error)
    const parsed = schema.safeParse(result)
    if (!parsed.success && task === 'expense') throw Error('Prueba con otra imagen o registra el gasto manualmente.')
    if (!parsed.success) throw Error('No se pudieron interpretar los datos. Prueba con una frase más sencilla.')
    return parsed.data
  } finally { signal.removeEventListener('abort', cancel) }
}

export const statusSchema = z.object({ available: z.boolean(), reason: z.string().optional() })
export type ModelStatus = z.infer<typeof statusSchema>

export type TurnBridge = (profile: string, session: string, key: string, prompt: string,
  history: Exchange[], onPartial: (text: string) => void, focus?: Focus, context?: TaskContext) => Promise<unknown>
export type Dialogue = { context?: TaskContext; focus?: Focus; session?: string; recent?: Exchange[]; onPartial?: (text: string) => void }

const answer = z.string().trim().min(1).max(1600)
const decision = z.union([
  z.strictObject({ mode: z.literal('finance'), topic: z.enum(['profit', 'customers', 'suppliers', 'checks', 'annual']),
    year: z.number().int().min(1901).optional() }),
  z.strictObject({ mode: z.literal('finance'), topic: z.literal('cash'),
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional() }),
  z.strictObject({ mode: z.literal('finance'), topic: z.literal('entry'), sequence: z.number().int().positive().safe().optional() }),
  z.strictObject({ mode: z.literal('finance'), topic: z.literal('risk') }),
  z.object({ mode: z.literal('resume'), target: z.enum(references).optional() }),
  z.object({ mode: z.literal('customer'), term: z.string().trim().max(250), assign: z.boolean() }),
  z.object({ mode: z.literal('recap'), text: answer.optional() }),
  z.object({ mode: z.literal('chat'), text: answer }),
  z.object({ mode: z.literal('clarify'), text: answer.optional() }),
  z.object({ mode: z.enum(['invoices', 'budgets']), edit: z.literal('undo').optional() }),
  z.object({ mode: z.enum(['query', 'invoice-schedules', 'lookup',
    'accounting', 'repeat', 'calendar', 'compare']) }),
])

// Each turn includes the last exchanges and local operation summaries.
// A restarted worker receives the same context as an existing one.
function restore(recent: Exchange[] = []) {
  const history: Exchange[] = []
  let space = 4000
  for (const pair of recent.slice(-4).reverse()) {
    if (!answer.safeParse(pair.assistant).success || !pair.user.trim()) break
    // Keep the approved answer to a very long turn. Never splice pieces of
    // the original question together into a different name or amount.
    const user = pair.user.length + pair.assistant.length <= space
      ? pair.user : 'Mensaje anterior omitido por longitud.'
    space -= user.length + pair.assistant.length
    if (space < 0) break
    history.unshift({ user, assistant: pair.assistant })
  }
  return history
}

export function closeChat(id: string, session: string) {
  window.invoicesDesktop?.assistantClose?.(id, session)
}

export async function converse(id: string, question: string, signal: AbortSignal, thread: Dialogue) {
  signal.throwIfAborted()
  const bridge = window.invoicesDesktop?.assistantTurn
  if (!bridge) throw Error('Vuelve a abrir Facturamas para iniciar la sesión del asistente.')
  const session = thread.session ?? crypto.randomUUID()
  const close = () => closeChat(id, session)
  signal.addEventListener('abort', close, { once: true })
  let active = true
  try {
    const result = await bridge(id, session, crypto.randomUUID(), question, restore(thread.recent), text => {
      if (active && !signal.aborted && answer.safeParse(text).success) thread.onPartial?.(text)
    }, thread.focus, thread.context)
    signal.throwIfAborted()
    const failure = z.object({ error: answer }).safeParse(result)
    if (failure.success) throw Error(failure.data.error)
    const parsed = decision.safeParse(result)
    if (!parsed.success) throw Error('No he podido interpretar la respuesta. ¿Puedes concretar la petición?')
    return parsed.data
  } finally {
    active = false
    signal.removeEventListener('abort', close)
    if (!thread.session) close()
  }
}
