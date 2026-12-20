import {
  ArrowLeftRight, BookOpen, BookOpenCheck, Building2, CalendarCheck, ChartNoAxesCombined,
  ClipboardCheck, FileInput, FilePlus2, ListTree, NotebookPen, Settings2, UserPlus,
} from 'lucide-react'

export const accounting = {
  accounting: { path: '/accounting', name: 'Revisión contable', icon: ClipboardCheck },
  purchases: { path: '/purchases', name: 'Facturas recibidas', icon: FileInput },
  suppliers: { path: '/suppliers', name: 'Proveedores', icon: Building2 },
  settlements: { path: '/settlements', name: 'Cobros y pagos', icon: ArrowLeftRight },
  journal: { path: '/journal', name: 'Diario', icon: BookOpen },
  ledger: { path: '/ledger', name: 'Mayor', icon: ListTree },
  balances: { path: '/balances', name: 'Sumas y saldos', icon: ChartNoAxesCombined },
  registers: { path: '/registers', name: 'Libros de IVA e IRPF', icon: BookOpenCheck },
  quarters: { path: '/quarters', name: 'Cierre trimestral', icon: CalendarCheck },
}

export const accountingActions = [
  { path: '/accounting-setup', name: 'Configuración contable', icon: Settings2 },
  { path: '/journal/new', name: 'Nuevo asiento', icon: NotebookPen },
  { path: '/balances/new', name: 'Nueva cuenta', icon: ListTree },
  { path: '/purchases/new', name: 'Nueva factura recibida', icon: FilePlus2 },
  { path: '/suppliers/new', name: 'Nuevo proveedor', icon: UserPlus },
]

const details = {
  accounting: 'Revisar operación',
  journal: 'Asiento',
  ledger: 'Mayor',
  purchases: 'Factura recibida',
  settlements: 'Registrar cobro o pago',
}

export const accountingRoutes = [
  ...Object.values(accounting).map(view => view.path), ...accountingActions.map(view => view.path),
  ...Object.keys(details).map(name => '/' + name + '/:id'),
]

export function accountingDetail(path: string, number?: string) {
  const match = path.match(/^\/([\w-]+)\/([\w-]+)$/)
  const key = match && Object.keys(details).find(name => name === match[1]) as keyof typeof details | undefined
  if (!match || !key) return
  const label = number || (key === 'ledger' ? match[2] : '')
  return { path, name: details[key] + (label ? ' · ' + label : ''), icon: accounting[key].icon }
}
