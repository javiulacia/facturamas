export const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.3.3'
export const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api').replace(/\/+$/, '')
export const API_TIMEOUT = 60_000
export const FILE_TIMEOUT = 180_000
