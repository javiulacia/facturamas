import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import manifest from '../../package.json' with { type: 'json' }
import { developerId } from './identity.mjs'
import { verifyImage } from './verify.mjs'

const image = resolve(process.env.MAC_DMG_PATH || '')
if (basename(image) !== 'Facturamas-' + manifest.version + '-arm64.dmg' || !existsSync(image)) {
  throw new Error('Indica la ruta absoluta del DMG de distribución actual en MAC_DMG_PATH.')
}
const { teamId } = developerId()
const profile = process.env.APPLE_NOTARY_KEYCHAIN_PROFILE || 'Facturamas'
const keychain = process.env.APPLE_NOTARY_KEYCHAIN
const auth = ['--keychain-profile', profile, ...(keychain ? ['--keychain', keychain] : [])]
function notary(...args) {
  const result = execFileSync('xcrun', ['notarytool', ...args, ...auth, '--output-format', 'json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return JSON.parse(result)
}

verifyImage(image, teamId)
// Submit only the outer container. Persist its ID separately so an interrupted
// wait or stapling failure can be retried without uploading the DMG again.
const receipt = image + '.submission-id'
const stapled = () => spawnSync('xcrun', ['stapler', 'validate', image], { stdio: 'ignore' }).status === 0
if (!stapled()) {
  if (!existsSync(receipt)) {
    console.log('Enviando el DMG firmado al servicio de notarización de Apple…')
    const { id } = notary('submit', image, '--no-wait')
    if (!id) throw new Error('Apple no devolvió el identificador de la solicitud.')
    writeFileSync(receipt, id + '\n', { flag: 'wx' })
  }
  const id = readFileSync(receipt, 'utf8').trim()
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw new Error('Identificador de notarización no válido.')
  console.log('Solicitud de Apple', id)
  const { status } = notary('wait', id, '--timeout', '30m')
  if (status !== 'Accepted') {
    throw new Error('Estado de Apple «' + status + '». Consulta el informe con xcrun notarytool log ' + id + ' usando el mismo perfil y llavero.')
  }
  console.log('Apple ha aceptado el DMG.')
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await delay(5000 * attempt)
    const result = spawnSync('xcrun', ['stapler', 'staple', image], { stdio: 'inherit' })
    if (result.status === 0) break
    if (attempt === 3) throw new Error('No se pudo adjuntar el ticket. Repite el comando para reintentar.')
  }
}
verifyImage(image, teamId, true)
const digest = execFileSync('shasum', ['-a', '256', basename(image)], { cwd: dirname(image), encoding: 'utf8' })
writeFileSync(image + '.sha256', digest)
console.log('DMG notarizado y verificado por Gatekeeper.', image)
console.log(digest.trim())
