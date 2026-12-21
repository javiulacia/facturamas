import { ArrowUpRight, CalendarClock, ChartNoAxesCombined, FilePlus2, Files, ReceiptText, Search, UserRound } from 'lucide-react'

const starters = [
  [FilePlus2, 'Crear una factura', 'Quiero hacer una factura paso a paso'],
  [ChartNoAxesCombined, 'Revisar ventas', '¿Cuánto he facturado este mes?'],
  [ReceiptText, 'Consultar el IVA', 'Explícame el IVA de este trimestre'],
  [CalendarClock, 'Prever emisiones', 'Prepara las facturas recurrentes del próximo mes'],
] as const
const lookups = [
  [UserRound, 'Encontrar un cliente', 'Busca al cliente Taller Norte'],
  [Search, 'Localizar una factura', 'Factura número 28'],
  [Files, 'Revisar cobros', '¿Qué facturas tengo pendientes de cobro?'],
  [ChartNoAxesCombined, 'Consultar ventas', '¿Cuánto facturé sin IVA este año?'],
] as const

export default function ChatWelcome({ chat, choose }: { chat: boolean; choose: (text: string) => void }) {
  return <div className="ai-welcome">
    <div className="ai-emblem" aria-hidden="true">
      <svg viewBox="0 0 84 78" width="82" height="76">
        <path fill="#2f80ed" d="M37 9C31 33 29 35 6 41c23 6 25 8 31 32 6-24 8-26 31-32C45 35 43 33 37 9Z" />
        <path fill="#81bdff" d="M37 9C31 33 29 35 6 41h31Zm0 64c6-24 8-26 31-32H37Z" />
        <path fill="#b5dbff" d="M65 1c-2.5 10-4 12-14 14 10 2.5 11.5 4 14 14 2.5-10 4-11.5 14-14C69 13 67.5 11 65 1Z" />
        <path fill="#539dff" d="M68 55c-2 7-3 8-10 10 7 2 8 3 10 10 2-7 3-8 10-10-7-2-8-3-10-10Z" />
      </svg>
    </div>
    <h1>{chat ? '¿En qué te ayudo hoy?' : 'Consulta tus facturas'}</h1>
    <p>{chat ? 'Escríbeme como quieras o elige una idea para empezar.' : 'Busca por cliente, periodo, importe o estado de cobro.'}</p>
    <div className="ai-starters">
      {(chat ? starters : lookups).map(([Icon, title, prompt]) => <button key={title} onClick={() => choose(prompt)}>
        <Icon size={20} aria-hidden="true" />
        <span><strong>{title}</strong><span>{prompt}</span></span>
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>)}
    </div>
  </div>
}
