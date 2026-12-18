import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { z } from 'zod'
import { request } from './model'

// Extract only reviewable fields. Neither raw OCR text, paths nor model-supplied
// identities can become part of the record sent to the finance API.
const amount = z.number().min(-1e11).max(1e11).nullable().transform(value => value ?? undefined)
const expenseSchema = z.object({
  vendor: z.string().trim().max(250),
  taxId: z.string().trim().max(64),
  expenseDate: z.union([z.iso.date(), z.literal('')]),
  invoiceNumber: z.string().trim().max(120),
  category: z.string().trim().max(120),
  currency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/),
  amount,
  baseAmount: amount,
  vatAmount: amount,
})

const limit = 6 * 1024 * 1024
const signatures = [
  { type: 'application/pdf', prefix: '%PDF-' },
  { type: 'image/png', prefix: '\x89PNG\r\n\x1a\n' },
  { type: 'image/jpeg', prefix: '\xff\xd8\xff' },
]

function readFile(file: File, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort)
      if (typeof reader.result !== 'string') return reject(Error('No se pudo leer el archivo.'))
      const data = reader.result.slice(reader.result.indexOf(',') + 1)
      const header = atob(data.slice(0, 12))
      if (!signatures.some(s => (!file.type || file.type === s.type) && header.startsWith(s.prefix))) {
        return reject(Error('El contenido del archivo no corresponde a un PDF, PNG o JPEG.'))
      }
      resolve(data)
    }
    reader.readAsDataURL(file)
  })
}

interface Props {
  profileId: string
  scanning: boolean
  disabled: boolean
  setScanning: (value: boolean) => void
  review: (data: z.infer<typeof expenseSchema>) => void
}

export function ExpenseScanner({ profileId, scanning, disabled, setScanning, review }: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const job = useRef<AbortController>()
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)

  // The parent unmounts the scanner when AI is disabled or the profile changes.
  const cancel = useCallback(() => {
    if (!job.current) return
    job.current.abort()
    job.current = undefined
    setScanning(false)
  }, [setScanning])
  useLayoutEffect(() => cancel, [cancel, profileId])

  async function scan(files: FileList | null) {
    if (disabled || job.current || !files?.length) return
    const file = files[0]
    if (files.length !== 1 || !file.size || file.size > limit ||
        (file.type && !signatures.some(s => file.type === s.type))) {
      setError('Elige un único archivo PDF, PNG o JPEG de hasta 6 MiB que contenga datos.')
      return
    }
    const controller = new AbortController()
    job.current = controller
    setScanning(true)
    setError('')
    try {
      const data = await readFile(file, controller.signal)
      const result = await request(profileId, 'expense', data, expenseSchema, controller.signal)
      if (!controller.signal.aborted) review(result)
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'No se pudo leer el documento. Puedes registrar el gasto manualmente.')
      }
    } finally {
      if (job.current === controller) {
        job.current = undefined
        setScanning(false)
      }
    }
  }

  return <section aria-label="Digitalizar gasto"
    onDragOver={event => {
      event.preventDefault()
      if (!disabled) setDragging(true)
    }}
    onDragLeave={() => setDragging(false)}
    onDrop={event => {
      event.preventDefault()
      setDragging(false)
      void scan(event.dataTransfer.files)
    }}
    className={'rounded-lg border border-dashed p-4 text-sm ' + (dragging ? 'bg-blue-50 border-blue-300' : 'bg-white')}>
    <input type="file" hidden ref={picker} disabled={disabled} aria-label="Justificante del gasto"
      accept="application/pdf,image/png,image/jpeg" onChange={event => {
        void scan(event.currentTarget.files)
        event.currentTarget.value = ''
      }} />
    <div className="flex flex-wrap items-center gap-3">
      {scanning ? <>
        <span role="status">Leyendo el justificante en este Mac…</span>
        <button type="button" className="text-blue-700" onClick={cancel}>Cancelar lectura</button>
      </> : <>
        <button type="button" className="inline-flex items-center gap-2 rounded-md border border-blue-300 bg-blue-50 px-4 py-2 font-medium text-blue-600 hover:bg-blue-100"
          disabled={disabled} onClick={() => picker.current?.click()}>
          <ScanLine size={16} aria-hidden="true" /> Digitalizar con IA
        </button>
        <div>
          <p>Selecciona o arrastra aquí un PDF, PNG o JPEG de hasta 6 MiB.</p>
          <p className="text-xs text-gray-500">El archivo se lee en este Mac. Solo se guardarán los campos que confirmes.</p>
        </div>
      </>}
    </div>
    {error && <p role="alert" className="mt-2 text-red-600">{error}</p>}
  </section>
}
