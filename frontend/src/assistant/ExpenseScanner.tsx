import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { expenseSchema, type ExpenseSuggestion } from './domain/expenses'
import { request } from './native'
import { expenseFileTypes, readExpenseAttachment, type ExpenseAttachment } from '../utils/expenseAttachment'

interface Props {
  profileId: string
  scanning: boolean
  disabled: boolean
  setScanning: (value: boolean) => void
  review: (data: ExpenseSuggestion, attachment: ExpenseAttachment) => void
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
    const controller = new AbortController()
    job.current = controller
    setScanning(true)
    setError('')
    try {
      const attachment = await readExpenseAttachment(files, controller.signal)
      const result = await request(profileId, 'expense', attachment.data, expenseSchema, controller.signal)
      if (!controller.signal.aborted) review(result, attachment)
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
      accept={expenseFileTypes} onChange={event => {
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
          <p className="text-xs text-gray-500">Se leerá en este Mac. El justificante se adjuntará al gasto cuando lo guardes.</p>
        </div>
      </>}
    </div>
    {error && <p role="alert" className="mt-2 text-red-600">{error}</p>}
  </section>
}
