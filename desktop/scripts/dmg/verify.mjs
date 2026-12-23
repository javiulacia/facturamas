import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import manifest from '../../package.json' with { type: 'json' }

export function verifyBuild(app) {
  const plist = join(app, 'Contents/Info.plist')
  const info = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }))
  if (info.CFBundleIdentifier !== manifest.config.appBundleId || info.CFBundleShortVersionString !== manifest.version) {
    throw new Error('El identificador y la versión de Facturamas deben coincidir con los del proyecto.')
  }
  execFileSync('lipo', ['-verify_arch', 'arm64', join(app, 'Contents/MacOS/Facturamas')])
}

function verifySignature(path, teamId, { bundle = false, runtime = true } = {}) {
  const local = teamId === '-'
  if (!local && !/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('El identificador del equipo de Apple no es válido.')
  const requirement = 'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists' +
    ` and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${teamId}"`
  execFileSync('codesign', ['--verify', '--strict', ...(bundle ? ['--deep'] : []), ...(local ? [] : ['-R=' + requirement]), path])
  const { status, stderr } = spawnSync('codesign', ['--display', '--verbose=4', path], { encoding: 'utf8' })
  const signed = local ? /^Signature=adhoc$/m : /^Timestamp=.+/m
  if (status !== 0 || !signed.test(stderr) || (runtime && !/flags=.*\bruntime\b/.test(stderr))) {
    throw new Error(`Revisa el sello de tiempo y la protección de ejecución de ${path}`)
  }
}

export function executablePaths(app) {
  // file -00 separates both paths and descriptions with NUL, including for fat binaries.
  const records = execFileSync('find', [app, '-type', 'f', '-exec', '/usr/bin/file', '-E', '-00', '{}', '+'],
    { encoding: 'utf8' }).split('\0')
  const binaries = new Set()
  for (let i = 0; i + 1 < records.length; i += 2) {
    if (records[i + 1].startsWith('Mach-O ')) binaries.add(records[i])
  }
  return binaries
}

export function verifyApp(appPath, teamId) {
  const app = resolve(appPath)
  verifySignature(app, teamId, { bundle: true })
  verifyBuild(app)
  const extension = join(app, 'Contents/Extensions/FacturamasIntents.appex')
  if (existsSync(extension)) verifySignature(extension, teamId, { bundle: true })

  // Deep verification alone doesn't check all executables packaged as resources.
  const binaries = executablePaths(app)
  const bin = join(app, 'Contents/Resources/app.asar.unpacked/bin')
  for (const name of ['facturamas-backend', 'facturamas-assistant', 'facturamas-hacienda', 'mongodb/mongod']) {
    if (!binaries.has(join(bin, name))) throw new Error(`Falta el ejecutable de ${name} en Facturamas.app`)
  }
  for (const binary of binaries) verifySignature(binary, teamId)
  console.log(`Verificadas las firmas de Facturamas y de sus ${binaries.size} binarios.`)
}

export function verifyImage(dmgPath, teamId, notarized = false) {
  if (teamId === '-' && notarized) throw new Error('La firma local no permite notarizar.')
  const image = resolve(dmgPath)
  verifySignature(image, teamId, { runtime: false })
  execFileSync('hdiutil', ['verify', '-quiet', image])
  if (notarized) {
    execFileSync('xcrun', ['stapler', 'validate', image], { stdio: 'inherit' })
    execFileSync('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-vv', image], { stdio: 'inherit' })
  }

  const mount = mkdtempSync(join(tmpdir(), 'facturamas-verify-'))
  let attached = false
  try {
    execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, image])
    attached = true
    const app = join(mount, 'Facturamas.app')
    if (readdirSync(mount).filter(name => !name.startsWith('.')).length !== 2 ||
        !lstatSync(app).isDirectory() || readlinkSync(join(mount, 'Applications')) !== '/Applications') {
      throw new Error('El DMG debe mostrar Facturamas.app y un enlace a Aplicaciones.')
    }
    verifyApp(app, teamId)
    if (notarized) execFileSync('spctl', ['--assess', '--type', 'execute', '-vv', app], { stdio: 'inherit' })
  } finally {
    if (attached) execFileSync('hdiutil', ['detach', mount])
    if (existsSync(mount)) rmdirSync(mount)
  }
}
