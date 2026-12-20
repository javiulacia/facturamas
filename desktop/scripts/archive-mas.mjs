import { execFileSync, spawnSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import plist from 'plist'
import { executablePaths } from './dmg/verify.mjs'
import { masBuild, readInfo, verifyMasBuild } from './mas-package.mjs'

export function archiveMetadata(info, team, signature) {
  const identity = /^Authority=(.+)$/m.exec(signature)?.[1]
  if (!identity?.startsWith('Apple Development: ')) throw new Error('Se requiere una firma Apple Development.')
  if (!/^[A-Z0-9]{10}$/.test(team) || info.ElectronTeamID !== team ||
      /^TeamIdentifier=(.+)$/m.exec(signature)?.[1] !== team) {
    throw new Error('MAS_TEAM_ID debe coincidir con el equipo de la firma y de Electron.')
  }
  const icon = info.CFBundleIconFile
  if (!icon?.endsWith('.icns') || basename(icon) !== icon) throw new Error('Revisa el icono de Facturamas.')
  const appPath = 'Applications/Facturamas.app'
  const options = {
    method: 'app-store-connect', teamID: team, signingStyle: 'automatic',
    manageAppVersionAndBuildNumber: false, uploadSymbols: false,
  }
  return {
    archive: {
      ArchiveVersion: 2, CreationDate: new Date(), Name: 'Facturamas', SchemeName: 'Facturamas',
      ApplicationProperties: {
        ApplicationPath: appPath, Architectures: ['arm64'],
        CFBundleIdentifier: info.CFBundleIdentifier,
        CFBundleShortVersionString: info.CFBundleShortVersionString,
        CFBundleVersion: info.CFBundleVersion,
        IconPaths: [appPath + '/Contents/Resources/' + icon],
        SigningIdentity: identity, Team: team,
      },
    },
    export: { ...options, destination: 'export' },
    upload: { ...options, destination: 'upload' },
  }
}

function verifyArchive(plan, team) {
  const { app, intents } = plan
  verifyMasBuild(plan)
  const info = readInfo(app)
  const { status, stderr } = spawnSync('/usr/bin/codesign', ['--display', '-vv', app], { encoding: 'utf8' })
  if (status !== 0) throw new Error('No se pudo leer la firma de Facturamas.')
  const metadata = archiveMetadata(info, team, stderr)
  if (!lstatSync(join(app, 'Contents', 'Resources', info.CFBundleIconFile)).isFile()) {
    throw new Error('Falta el icono de Facturamas.')
  }
  for (const target of [app, intents]) {
    if (!lstatSync(join(target, 'Contents', 'embedded.provisionprofile')).isFile()) {
      throw new Error('Falta un perfil de desarrollo.')
    }
  }
  // --deep checks the bundle structure. Check the team of every executable separately.
  const requirement = `anchor apple generic and certificate leaf[subject.OU] = "${team}"`
  for (const target of [app, intents, ...executablePaths(app)]) {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', ...(target === app ? ['--deep'] : []),
      '-R=' + requirement, target])
  }
  return metadata
}

function archiveMas(plan, team) {
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Indica un MAS_TEAM_ID válido.')
  verifyMasBuild(plan)
  const dir = mkdtempSync(join(plan.out, 'archive-' + plan.build + '-'))
  try {
    const archive = join(dir, 'Facturamas.xcarchive')
    const applications = join(archive, 'Products', 'Applications')
    const app = join(applications, basename(plan.app))
    mkdirSync(applications, { recursive: true })
    execFileSync('/usr/bin/ditto', [plan.app, app])
    // Verify the exact tree Xcode will consume. Keep the signed input untouched.
    const data = verifyArchive({ ...plan, app, intents: join(app, relative(plan.app, plan.intents)) }, team)
    const write = (path, value) => writeFileSync(path, plist.build(value), { flag: 'wx', mode: 0o600 })
    write(join(archive, 'Info.plist'), data.archive)
    write(join(dir, 'export.plist'), data.export)
    write(join(dir, 'upload.plist'), data.upload)
    return dir
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

if (import.meta.filename === process.argv[1]) {
  if (process.argv.length !== 2) throw new Error('archive:mas solo crea el archivo local y no admite opciones.')
  console.log(archiveMas(masBuild(), process.env.MAS_TEAM_ID))
}
