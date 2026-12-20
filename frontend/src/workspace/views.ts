import {
  BookUser, CalendarDays, FilePenLine, FilePlus2, FileText, Landmark, LayoutDashboard,
  Plus, Receipt, ReceiptText, Repeat2, Settings, Sparkles, Users, type LucideIcon,
} from 'lucide-react'
import { blank, type Tab } from './tabs'
import { accounting, accountingActions, accountingDetail } from '../accounting/routes'

export type View = { path: string; name: string; icon: LucideIcon }
export const dashboard = { path: '/dashboard', name: 'Resumen', icon: LayoutDashboard }
export const assistant = { path: '/assistant', name: 'Asistente', icon: Sparkles }
export const settings = { path: '/settings', name: 'Configuración', icon: Settings }
export const groups = [
  { title: 'Facturación', views: [
    { path: '/invoices', name: 'Facturas', icon: ReceiptText },
    { path: '/budgets', name: 'Presupuestos', icon: FileText },
    { path: '/invoice-schedules', name: 'Programaciones', icon: Repeat2 },
  ] },
  { title: 'Finanzas', views: [
    accounting.purchases,
    { path: '/expenses', name: 'Gastos', icon: Receipt },
    { path: '/bank-movements', name: 'Banco', icon: Landmark },
    accounting.settlements,
    { path: '/fiscal-calendar', name: 'Calendario fiscal', icon: CalendarDays },
  ] },
  { title: 'Contabilidad', views: [
    accounting.accounting, accounting.journal, accounting.ledger, accounting.balances,
    accounting.registers, accounting['fixed-assets'], accounting.inventory, accounting.deferrals,
    accounting.cashVAT, accounting.modules, accounting.quarters, accounting.yearEnd, accounting.annualReports,
  ] },
  { title: 'Agenda', views: [
    { path: '/clients', name: 'Clientes', icon: Users },
    accounting.suppliers,
    { path: '/contacts', name: 'Contactos', icon: BookUser },
  ] },
]
export const shortcuts = [
  { path: '/invoices/new', name: 'Nueva factura', icon: FilePlus2 },
  { path: '/budgets/new', name: 'Nuevo presupuesto', icon: FilePenLine },
]
const recordForms = [
  { path: '/invoice-schedules/new', name: 'Nueva programación', editName: 'Editar programación', icon: Repeat2 },
  { path: '/clients/new', name: 'Nuevo cliente', editName: 'Editar cliente', icon: Users },
  { path: '/contacts/new', name: 'Nuevo contacto', editName: 'Editar contacto', icon: BookUser },
]
export const views = [dashboard, assistant, ...groups.flatMap(group => group.views), settings, ...shortcuts, ...recordForms, ...accountingActions]
const empty = { path: blank, name: 'Nueva pestaña', icon: Plus }

export function describe({ path, number }: Pick<Tab, 'path' | 'number'>): View {
  const exact = views.find(view => view.path === path)
  if (exact) return exact
  const edit = path.match(/^(\/[\w-]+)\/[\w-]+\/edit$/)
  const form = edit && recordForms.find(view => view.path === edit[1] + '/new')
  if (form) return { path, name: number ? `${form.editName} · ${number}` : form.editName, icon: form.icon }
  const match = path.match(/^\/(invoices|budgets)\/([\w-]+)(\/edit)?$/)
  if (!match) return accountingDetail(path, number) ?? empty
  const invoice = match[1] === 'invoices'
  const name = invoice ? 'Factura' : 'Presupuesto'
  return { path, name: (match[3] ? 'Editar ' + name.toLowerCase() : name) + (number ? ' ' + number : ''), icon: invoice ? ReceiptText : FileText }
}
