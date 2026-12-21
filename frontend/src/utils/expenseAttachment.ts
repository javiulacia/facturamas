export interface ExpenseAttachment {
  filename: string
  data: string
}

const signatures = [
  { type: 'application/pdf', prefix: '%PDF-' },
  { type: 'image/png', prefix: '\x89PNG\r\n\x1a\n' },
  { type: 'image/jpeg', prefix: '\xff\xd8\xff' },
]

export const expenseFileTypes = signatures.map(s => s.type).join(',')

// Manual entry and scanning use the same bytes. Only the original file picker
// provides the name and contents, never an OCR result or a model response.
export function readExpenseAttachment(files: FileList, signal?: AbortSignal): Promise<ExpenseAttachment> {
  const file = files[0]
  if (files.length !== 1 || !file.size || file.size > 6 * 1024 * 1024 ||
      (file.type && !signatures.some(s => file.type === s.type))) {
    throw Error('Elige un único archivo PDF, PNG o JPEG de hasta 6 MiB que contenga datos.')
  }
  const filename = file.name.split(/[\\/]/).pop()?.trim()
  if (!filename || filename === '.' || filename === '..' || /[:\x00-\x1f\x7f]/.test(filename)) {
    throw Error('Revisa el nombre del archivo y vuelve a elegirlo.')
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal?.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => {
      signal?.removeEventListener('abort', abort)
      if (typeof reader.result !== 'string') return reject(Error('No se pudo leer el archivo.'))
      const data = reader.result.slice(reader.result.indexOf(',') + 1)
      const header = atob(data.slice(0, 12))
      if (!signatures.some(s => (!file.type || file.type === s.type) && header.startsWith(s.prefix))) {
        return reject(Error('El contenido del archivo no corresponde a un PDF, PNG o JPEG.'))
      }
      resolve({ filename, data })
    }
    reader.readAsDataURL(file)
  })
}
