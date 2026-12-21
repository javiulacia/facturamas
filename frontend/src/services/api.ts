import { asSnapshot, type Snapshot } from '../accounting/model'
import { dataChanged } from '../workspace/refresh'
import type { Client, Contact, Invoice, Budget, InvoiceSchedule, Profile } from '../types'
import type { NewProfile } from '../utils/newProfile'
import type { Settings } from '../utils/validation'
import { readPreference, savePreference } from '../utils/preferences'
import axios, { isAxiosError } from 'axios'
import { API_BASE_URL, API_TIMEOUT, FILE_TIMEOUT } from '../constants'

export const ACTIVE_PROFILE_STORAGE_KEY = 'invoices.activeProfileId'

// Axios errors may include full invoice and customer data in config.data.
// Only surface a message, never log the request or the full error object.
export function apiError(error: unknown, fallback: string) {
  if (!isAxiosError(error)) return fallback
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return 'Se agotó el tiempo de espera. Comprueba el resultado antes de repetir la operación.'
  }
  const message = error.response?.data?.error
  return typeof message === 'string' && message ? message : fallback
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT,
  headers: {
    'Content-Type': 'application/json',
  },
})

const dueSchedules = '/invoice-schedules/generate-due'

apiClient.interceptors.response.use(response => {
  const unchanged = response.config.url === dueSchedules && response.status === 204
  if (!unchanged && response.config.responseType !== 'blob' && ['post', 'put', 'patch', 'delete'].includes(response.config.method ?? '')) {
    dataChanged()
  }
  return response
})

const apiOrigin = API_BASE_URL.replace(/\/api$/, '')

export function resolveAssetUrl(url?: string) {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  if (url.startsWith('/')) return `${apiOrigin}${url}`
  return url
}

export function getStoredActiveProfileId() {
  // A second browser window can have a different profile. Only use storage
  // on first load, never to change the profile when refreshing settings.
  const active = apiClient.defaults.headers.common['X-Profile-Id']
  return typeof active === 'string' ? active : readPreference(ACTIVE_PROFILE_STORAGE_KEY)
}

export function setStoredActiveProfileId(profileId: string) {
  if (profileId) apiClient.defaults.headers.common['X-Profile-Id'] = profileId
  else delete apiClient.defaults.headers.common['X-Profile-Id']
  savePreference(ACTIVE_PROFILE_STORAGE_KEY, profileId)
}

export const settingsAPI = {
  getSettings: (signal?: AbortSignal) => apiClient.get<Settings>('/settings', { signal }),
  exportBackup: (profileId: string) => apiClient.get<Blob>('/settings/backup', {
    timeout: FILE_TIMEOUT, params: { scope: 'profile' }, headers: { 'X-Profile-Id': profileId }, responseType: 'blob',
  }),
  importBackup: (backup: unknown, profileId?: string) => apiClient.post('/settings/import-backup', backup, {
    timeout: FILE_TIMEOUT, params: profileId ? { scope: 'profile', profileId } : undefined,
  }),
  updateSettings: (profileId: string, settings: Settings & { logoData?: string }) =>
    apiClient.put<Settings>('/settings', settings, { headers: { 'X-Profile-Id': profileId } }),
  resetInvoices: (profileId: string) => apiClient.post('/settings/reset-invoices', null, { headers: { 'X-Profile-Id': profileId } }),
  resetClients: (profileId: string) => apiClient.post('/settings/reset-clients', null, { headers: { 'X-Profile-Id': profileId } }),
  resetContacts: (profileId: string) => apiClient.post('/settings/reset-contacts', null, { headers: { 'X-Profile-Id': profileId } }),
}

export const profilesAPI = {
  createProfile: (profile: NewProfile) => apiClient.post<Profile & { id: string }>('/profiles', profile),
  listProfiles: () => apiClient.get<(Profile & { id: string })[]>('/profiles'),
}

export const clientsAPI = {
  listClients: (signal?: AbortSignal) => apiClient.get<Client[]>('/clients', { signal }),
  getClient: (id: string, signal?: AbortSignal) => apiClient.get<Client>(`/clients/${id}`, { signal }),
  createClient: (client: Client) => apiClient.post<Client>('/clients', client),
  updateClient: (id: string, client: Client) => apiClient.put<Client>(`/clients/${id}`, client),
  deleteClient: (id: string) => apiClient.delete(`/clients/${id}`),
}

export const contactsAPI = {
  listContacts: (signal?: AbortSignal) => apiClient.get<Contact[]>('/contacts', { signal }),
  getContact: (id: string, signal?: AbortSignal) => apiClient.get<Contact>(`/contacts/${id}`, { signal }),
  createContact: (contact: Contact) => apiClient.post<Contact>('/contacts', contact),
  updateContact: (id: string, contact: Contact) => apiClient.put<Contact>(`/contacts/${id}`, contact),
  deleteContact: (id: string) => apiClient.delete(`/contacts/${id}`),
}

const withProfileQuery = (path: string, profileId?: string) => {
  if (!profileId) return `${apiOrigin}${path}`
  return `${apiOrigin}${path}?profileId=${encodeURIComponent(profileId)}`
}

// Keep catch-up on opening a list, without letting GET issue a sale. Pin the
// profile for both requests even if the user switches tabs while waiting.
async function catchUp(profileId: string, signal?: AbortSignal) {
  const config = { signal, headers: { 'X-Profile-Id': profileId } }
  await apiClient.post(dueSchedules, undefined, { ...config, timeout: FILE_TIMEOUT })
  return config
}

async function afterScheduledInvoices<T>(path: string, signal?: AbortSignal) {
  const config = await catchUp(getStoredActiveProfileId() || '', signal)
  return apiClient.get<T[]>(path, config)
}

// Go may return null for an empty slice. Other payloads must not look like
// an empty profile or reach a renderer that expects a list of records.
function dashboardRows<T extends object>(value: T[] | null): T[] {
  if (value === null) return []
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw Error('Lista de datos incorrecta.')
  }
  return value
}

function dashboardBooks(data: Snapshot) {
  const books = asSnapshot(data)
  dashboardRows(books.items)
  dashboardRows(books.pending)
  if (!Array.isArray(books.closed) || (books.config && typeof books.config.start !== 'string')) return null
  for (const entry of books.entries) {
    dashboardRows(entry.taxes)
    if (dashboardRows(entry.lines).some(line => typeof books.accounts[line.account] !== 'string')) return null
  }
  return books
}

// Read the lists and the books after a single catch-up for this profile.
export async function readDashboard(profileId: string, signal: AbortSignal) {
  const config = await catchUp(profileId, signal)
  const [invoices, budgets, schedules, books] = await Promise.all([
    apiClient.get<Invoice[]>('/invoices', config).then(({ data }) => dashboardRows(data)),
    apiClient.get<Budget[]>('/budgets', config).then(({ data }) => dashboardRows(data)),
    apiClient.get<InvoiceSchedule[]>('/invoice-schedules', config).then(({ data }) => dashboardRows(data)),
    apiClient.get<Snapshot>('/accounting', config).then(({ data }) => dashboardBooks(data)).catch(() => null),
  ])
  if (invoices.some(i => typeof i.client?.name !== 'string' || (i.number != null && typeof i.number !== 'string'))) {
    throw Error('Factura incorrecta.')
  }
  for (const schedule of schedules) {
    if (schedule.active && !dashboardRows(schedule.lines).length) throw Error('Programación sin líneas.')
  }
  return { invoices, budgets, schedules, books }
}

export const invoicesAPI = {
  listInvoices: (signal?: AbortSignal) => afterScheduledInvoices<Invoice>('/invoices', signal),
  getInvoice: (id: string, signal?: AbortSignal) => apiClient.get<Invoice>(`/invoices/${id}`, { signal }),
  getInvoicePdfUrl: (id: string, profileId?: string) => withProfileQuery(`/api/invoices/${id}/pdf`, profileId),
  downloadInvoicePdf: (id: string) => apiClient.get(`/invoices/${id}/pdf/download`, { responseType: 'blob' }),
  downloadZip: (ids: string[], clientName: string, taxId: string, profileId?: string) =>
    apiClient.post<Blob>('/invoices/download-zip', { ids, clientName, taxId }, {
      timeout: FILE_TIMEOUT, responseType: 'blob', ...(profileId && { headers: { 'X-Profile-Id': profileId } }),
    }),
  createInvoice: (invoice: Invoice, key: string) =>
    apiClient.post<Invoice>('/invoices', invoice, { headers: { 'Idempotency-Key': key } }),
  setStatus: (id: string, status: Invoice['status']) => apiClient.put<Invoice>(`/invoices/${id}`, { status }),
  updateInvoice: (id: string, invoice: Invoice) => apiClient.put<Invoice>(`/invoices/${id}`, invoice),
  deleteInvoice: (id: string) => apiClient.delete(`/invoices/${id}`),
  duplicateInvoice: (id: string) => apiClient.post<Invoice>(`/invoices/${id}/duplicate`),
}

export const budgetsAPI = {
  listBudgets: (signal?: AbortSignal) => apiClient.get<Budget[]>('/budgets', { signal }),
  getBudget: (id: string, signal?: AbortSignal) => apiClient.get<Budget>(`/budgets/${id}`, { signal }),
  createBudget: (budget: Budget) => apiClient.post<Budget>('/budgets', budget),
  updateBudget: (id: string, budget: Budget) => apiClient.put<Budget>(`/budgets/${id}`, budget),
  deleteBudget: (id: string) => apiClient.delete(`/budgets/${id}`),
  duplicateBudget: (id: string) => apiClient.post<Budget>(`/budgets/${id}/duplicate`),
  convertToInvoice: (id: string) => apiClient.post<Invoice>(`/budgets/${id}/convert-to-invoice`),
}

export const invoiceSchedulesAPI = {
  listSchedules: (signal?: AbortSignal) => afterScheduledInvoices<InvoiceSchedule>('/invoice-schedules', signal),
  getSchedule: (id: string, signal?: AbortSignal) => apiClient.get<InvoiceSchedule>(`/invoice-schedules/${id}`, { signal }),
  createSchedule: (schedule: InvoiceSchedule) => apiClient.post<InvoiceSchedule>('/invoice-schedules', schedule),
  updateSchedule: (id: string, schedule: InvoiceSchedule) => apiClient.put<InvoiceSchedule>(`/invoice-schedules/${id}`, schedule),
  deleteSchedule: (id: string) => apiClient.delete(`/invoice-schedules/${id}`),
  generateDueInvoices: (id: string) => apiClient.post(`/invoice-schedules/${id}/generate-due`),
}

export default apiClient
