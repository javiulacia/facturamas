import { useRef, useState, type ChangeEvent, type Ref } from 'react'
import { ImageIcon, Link2, Upload } from 'lucide-react'
import { resolveAssetUrl } from '../services/api'
import { isStoredLogo } from '../utils/validation'

type Logo = string | { name: string; src: string }
type Props = {
  profileId?: string
  value?: Logo
  onChange: (value: Logo) => void
  urlRef: Ref<HTMLInputElement>
  error?: string
  reading: boolean
  onReading: (reading: boolean) => void
}

const formats = [
  { type: 'image/png', signature: '\x89PNG\r\n\x1a\n' },
  { type: 'image/jpeg', signature: '\xff\xd8\xff' },
  { type: 'image/gif', signature: 'GIF87a' },
  { type: 'image/gif', signature: 'GIF89a' },
]

async function readLogo(file: File) {
  if (!file.size || file.size > 5 * 1024 * 1024) throw Error('Elige una imagen con contenido de hasta 5 MiB.')
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result !== 'string') return reject(Error('No se pudo leer el archivo.'))
      resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
  const header = atob(data.slice(0, 12))
  const format = formats.find(({ signature }) => header.startsWith(signature))
  if (!format || (file.type && file.type !== format.type)) throw Error('Elige un archivo PNG, JPEG o GIF válido.')
  const image = new Image()
  image.src = 'data:' + format.type + ';base64,' + data
  try { await image.decode() } catch { throw Error('No se pudo abrir la imagen. Prueba con otro archivo.') }
  if (image.naturalWidth > 8192 || image.naturalHeight > 8192 || image.naturalWidth * image.naturalHeight > 16_000_000) {
    throw Error('La imagen supera los 16 megapíxeles o los 8192 píxeles por lado.')
  }
  return { name: file.name, src: image.src }
}

export default function ProfileLogo({ profileId, value = '', onChange, urlRef, error, reading, onReading }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState('')
  const [missing, setMissing] = useState('')
  const file = typeof value === 'object' ? value : undefined
  // Only preview a local copy. Remote addresses go through the backend on save.
  const stored = typeof value === 'string' && isStoredLogo(value) && value.startsWith('/api/assets/logos/' + profileId + '-')
  const src = file?.src ?? (stored ? resolveAssetUrl(value) : '')
  const url = typeof value === 'string' && !stored ? value : ''

  function change(next: Logo) {
    setFileError('')
    setMissing('')
    onChange(next)
  }

  async function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    event.currentTarget.value = ''
    onReading(true)
    try {
      const next = await readLogo(file)
      if (input.current) change(next)
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : 'No se pudo leer el logotipo.')
    } finally {
      onReading(false)
    }
  }

  return <section aria-label="Identidad" className="prefs-logo">
    <h2><ImageIcon />Identidad</h2>
    <p>Logotipo de las facturas y los presupuestos.</p>
    <div className="prefs-logo-file">
      <div className="prefs-logo-preview">
        {src && missing !== src ? <img src={src} alt="Vista previa del logotipo" onError={() => setMissing(src)} />
          : <>{url ? <Link2 /> : <ImageIcon />}<span>{url ? 'Desde URL' : src ? 'Sin vista previa' : 'Sin logotipo'}</span></>}
      </div>
      <div>
        <input ref={input} hidden type="file" aria-label="Archivo del logotipo"
          accept="image/png,image/jpeg,image/gif" disabled={reading} onChange={select} />
        <button type="button" className="prefs-btn" disabled={reading} onClick={() => input.current?.click()}>
          <Upload />{reading ? 'Leyendo…' : src ? 'Cambiar archivo' : 'Elegir archivo'}
        </button>
        {value && <button className="prefs-link" type="button" disabled={reading} onClick={() => change('')}>Quitar logotipo</button>}
      </div>
    </div>
    {file && <p className="prefs-file">{file.name}</p>}
    {fileError && <p role="alert" className="prefs-warning">{fileError}</p>}
    <div className="prefs-grid">
      <label className="full">URL del logotipo
        <input type="url" ref={urlRef} placeholder="https://ejemplo.es/logo.png" value={url}
          disabled={reading} aria-invalid={!!error} onChange={event => change(event.target.value)} />
        {error && <small>{error}</small>}
      </label>
    </div>
    <p className="prefs-footnote">Elige un archivo o pega una URL pública. PNG, JPEG o GIF de hasta 5 MiB y 16 megapíxeles.</p>
  </section>
}
