import {
  ArrowLeftRight, BookOpen, BookOpenCheck, Building2, CalendarCheck, ChartNoAxesCombined,
  ClipboardCheck, FileInput, FilePlus2, ListTree, NotebookPen, Settings2, UserPlus,
  Boxes, CalendarRange, CalendarSync, ChartSpline, Monitor, Calculator, ReceiptEuro, FileSpreadsheet,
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
  cashVAT: { path: '/cash-vat', name: 'Criterio de caja', icon: ReceiptEuro },
  modules: { path: '/modules', name: 'Estimación objetiva', icon: Calculator },
  quarters: { path: '/quarters', name: 'Cierre trimestral', icon: CalendarCheck },
  'fixed-assets': { path: '/fixed-assets', name: 'Inmovilizado', icon: Monitor },
  inventory: { path: '/inventory', name: 'Existencias', icon: Boxes },
  deferrals: { path: '/deferrals', name: 'Periodificaciones', icon: CalendarSync },
  yearEnd: { path: '/year-end', name: 'Cierre anual', icon: CalendarRange },
  annualReports: { path: '/annual-reports', name: 'Informes anuales', icon: ChartSpline },
}

export const accountingActions = [
  { path: '/special-purchase', name: 'Compra especial', icon: FileSpreadsheet },
  { path: '/fixed-assets/new', name: 'Nuevo activo', icon: Monitor },
  { path: '/inventory/new', name: 'Ajustar existencias', icon: Boxes },
  { path: '/deferrals/new', name: 'Nueva periodificación', icon: CalendarSync },
  { path: '/accounting-setup', name: 'Configuración contable', icon: Settings2 },
  { path: '/journal/new', name: 'Nuevo asiento', icon: NotebookPen },
  { path: '/balances/new', name: 'Nueva cuenta', icon: ListTree },
  { path: '/purchases/new', name: 'Nueva factura recibida', icon: FilePlus2 },
  { path: '/suppliers/new', name: 'Nuevo proveedor', icon: UserPlus },
]

const details = {
  'fixed-assets': 'Ficha de activo',
  deferrals: 'Aplicar periodificación',
  accounting: 'Revisar operación',
  quarters: 'Cierre trimestral',
  journal: 'Asiento',
  ledger: 'Mayor',
  purchases: 'Factura recibida',
  settlements: 'Registrar cobro o pago',
}

export const accountingRoutes = [
  '/fixed-assets/:id/depreciate', '/fixed-assets/:id/dispose',
  ...Object.values(accounting).map(view => view.path), ...accountingActions.map(view => view.path),
  ...Object.keys(details).map(name => '/' + name + '/:id'),
]

export function accountingDetail(path: string, number?: string) {
  const asset = path.match(/^\/fixed-assets\/[\w-]+\/(depreciate|dispose)$/)
  if (asset) return { path, name: asset[1] === 'depreciate' ? 'Amortizar activo' : 'Baja de activo', icon: Monitor }
  const match = path.match(/^\/([\w-]+)\/([\w-]+)$/)
  const key = match && Object.keys(details).find(name => name === match[1]) as keyof typeof details | undefined
  if (!match || !key) return
  const period = key === 'quarters' && match[2].match(/^(\d{4})-Q([1-4])$/)
  const label = period ? period[2] + 'T ' + period[1] : number || (key === 'ledger' ? match[2] : '')
  return { path, name: details[key] + (label ? ' · ' + label : ''), icon: accounting[key].icon }
}
