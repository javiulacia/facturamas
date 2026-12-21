import { z } from 'zod'

const emptyStringToUndefined = (value: unknown) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined
  }

  return value
}

export const InvoiceLineSchema = z.object({
  description: z.string().trim().min(1, 'Indica una descripción.'),
  quantity: z.number().min(-1e10).max(1e10).refine(value => value !== 0, 'La cantidad no puede ser cero'),
  unitPrice: z.number().nonnegative('El precio no puede ser negativo.').max(1e10),
  vat: z.number().min(0).max(100, 'El IVA debe estar entre 0 y 100.'),
  withholding: z.number().min(0).max(100, 'La retención debe estar entre 0 y 100.'),
  subtotal: z.number().default(0),
  vatAmount: z.number().default(0),
  withholdingAmount: z.number().default(0),
  lineTotal: z.number().default(0),
})

export const ClientSchema = z.object({
  name: z.string().trim().min(1, 'Indica el nombre del cliente.'),
  taxId: z.string().trim().min(1, 'Indica el identificador fiscal.'),
  address: z.string().trim().min(1, 'Indica la dirección.'),
  city: z.string().trim().min(1, 'Indica la localidad.'),
  postalCode: z.string().trim().min(1, 'Indica el código postal.'),
  country: z.string().trim().min(1, 'Indica el país.'),
  email: z.preprocess(emptyStringToUndefined, z.string().email('Indica un correo electrónico válido.').optional()),
})

export const ClientDataSchema = ClientSchema.extend({ id: z.string().optional() })

export const ContactSchema = z.object({
  company: z.string().optional(),
  name: z.string().trim().min(1, 'Indica el nombre del contacto.'),
  role: z.string().optional(),
  phone: z.string().optional(),
  email: z.preprocess(emptyStringToUndefined, z.string().email('Indica un correo electrónico válido.').optional()),
})

export const InvoiceSchema = z.object({
  issueDate: z.coerce.date(),
  dueDate: z.preprocess(emptyStringToUndefined, z.coerce.date().optional()),
  status: z.enum(['issued', 'paid']).default('issued'),
  billingUnit: z.enum(['hours', 'days', 'service']).default('hours'),
  client: ClientDataSchema,
  lines: z.array(InvoiceLineSchema).min(1, 'Añade al menos una línea.'),
  notes: z.string().optional(),
  currency: z.string().default('EUR'),
})

export const BudgetSchema = z.object({
  issueDate: z.coerce.date(),
  validUntil: z.preprocess(emptyStringToUndefined, z.coerce.date().optional()),
  status: z.enum(['draft', 'sent', 'accepted', 'rejected', 'converted']).default('draft'),
  billingUnit: z.enum(['hours', 'days', 'service']).default('hours'),
  client: ClientDataSchema,
  lines: z.array(InvoiceLineSchema).min(1, 'Añade al menos una línea.'),
  notes: z.string().optional(),
  currency: z.string().default('EUR'),
})

export const InvoiceScheduleSchema = z.object({
  name: z.string().trim().min(1, 'Indica el nombre de la programación.'),
  startDate: z.coerce.date(),
  nextRunDate: z.preprocess(emptyStringToUndefined, z.coerce.date().optional()),
  endDate: z.preprocess(emptyStringToUndefined, z.coerce.date().optional()),
  dueDays: z.number().int().min(0, 'El vencimiento no puede ser negativo.'),
  interval: z.number().int().min(1, 'El intervalo debe ser de al menos 1.'),
  frequency: z.enum(['weekly', 'monthly']),
  status: z.enum(['issued', 'paid']).default('issued'),
  billingUnit: z.enum(['hours', 'days', 'service']).default('hours'),
  client: ClientDataSchema,
  lines: z.array(InvoiceLineSchema).min(1, 'Añade al menos una línea.'),
  notes: z.string().optional(),
  currency: z.string().default('EUR'),
  active: z.boolean().default(true),
})

export function isStoredLogo(value: string) {
  return /^\/api\/assets\/logos\/[a-f0-9]{24}-[a-f0-9]{16}\.(png|jpg|gif)$/.test(value)
}

export const SettingsSchema = z.object({
  name: z.string().trim().min(1, 'Indica el nombre o la razón social.'),
  taxId: z.string().trim().min(1, 'Indica el identificador fiscal.'),
  address: z.string().trim().min(1, 'Indica la dirección.'),
  city: z.string().trim().min(1, 'Indica la localidad.'),
  postalCode: z.string().trim().min(1, 'Indica el código postal.'),
  country: z.string().trim().min(1, 'Indica el país.'),
  email: z.string().trim().email('Indica un correo electrónico válido.'),
  phone: z.string().optional(),
  iban: z.string().optional(),
  logoUrl: z.string().trim().refine((value) => {
    if (!value || isStoredLogo(value)) return true
    try {
      const url = new URL(value)
      return /^https?:\/\//i.test(value) && !url.username && !url.password
    } catch { return false }
  }, 'Indica la URL pública de una imagen HTTP o HTTPS.').optional(),
  defaultCurrency: z.string().default('EUR'),
  defaultVat: z.number().min(0, 'El IVA debe estar entre 0 y 100.').max(100, 'El IVA debe estar entre 0 y 100.'),
  defaultWithholding: z.number().min(0, 'La retención debe estar entre 0 y 100.').max(100, 'La retención debe estar entre 0 y 100.'),
  defaultSeries: z.string().trim().min(1, 'Indica la serie de facturación.'),
})

export type InvoiceLine = z.infer<typeof InvoiceLineSchema>
export type ClientData = z.infer<typeof ClientDataSchema>
export type Client = z.infer<typeof ClientSchema>
export type Contact = z.infer<typeof ContactSchema>
export type Invoice = z.infer<typeof InvoiceSchema>
export type Budget = z.infer<typeof BudgetSchema>
export type InvoiceSchedule = z.infer<typeof InvoiceScheduleSchema>
export type Settings = z.infer<typeof SettingsSchema>
