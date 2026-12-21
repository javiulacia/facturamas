import DraftMemory from './DraftMemory'
import type { Chat, Reply } from './conversation'
import { formatCurrency } from '../utils'

const labels = { invoices: 'factura', budgets: 'presupuesto', 'invoice-schedules': 'programación' }

export default function Proposal({ chat, reply }: { chat: Chat; reply: Extract<Reply, { type: 'proposal' }> }) {
  const { draft, kind } = reply
  const { cliente, concepto, horas, precioHora, precioFijo, vencimientoDias, schedule } = draft
  const price = schedule?.servicePrice ?? precioHora
  const fixed = precioFijo || schedule?.servicePrice != null
  if (!cliente && !concepto && horas == null && price == null && !schedule) return null
  return <section className="ai-answer">
    <span className="ai-metric">Propuesta de {labels[kind]} · Sin guardar</span>
    <strong>{cliente || 'Cliente por completar'}</strong>
    <p>{concepto || 'Concepto por completar'}</p>
    <div>{fixed ? 'Servicio' : horas == null ? 'Horas por completar' : horas + ' h'} · {price == null
      ? 'Precio por completar' : formatCurrency(price, chat.profile.defaultCurrency || 'EUR') + (fixed ? '' : '/h')} sin IVA</div>
    {vencimientoDias != null && <p>Plazo de pago de {vencimientoDias} días</p>}
    {schedule && <p>En pausa · Cada {schedule.interval} {schedule.frequency === 'weekly' ? 'semana' : 'mes'}{schedule.interval > 1
      ? schedule.frequency === 'weekly' ? 's' : 'es' : ''} · {schedule.startDate || 'Inicio por definir'}</p>}
    <button className="prefs-btn primary" onClick={() => chat.review(kind, draft)}>Revisar {labels[kind]}</button>
    {kind !== 'invoice-schedules' && <DraftMemory profile={chat.profile} draft={draft}
      onReview={proposal => chat.review(kind, proposal)} />}
  </section>
}
