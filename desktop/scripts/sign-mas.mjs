import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { sign } from '@electron/osx-sign'
import plist from 'plist'
import manifest from '../package.json' with { type: 'json' }
import { executablePaths } from './dmg/verify.mjs'
import { masBuild, readInfo, verifyMasBuild, writeInfo } from './mas-package.mjs'
import { masEntitlements, selectMasIdentity, validateProfile } from './mas-signing.mjs'

const development = process.argv[2] === '--development'
if (process.argv.length !== (development ? 3 : 2)) throw new Error('Única opción admitida: --development')
const plan = masBuild()
const { app, intents, pkg } = plan
const { MAS_TEAM_ID: team, MAS_APP_PROFILE, MAS_INTENTS_PROFILE } = process.env
if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('MAS_TEAM_ID debe ser el identificador de equipo de Apple.')
if (existsSync(pkg)) throw new Error('Ya existe un paquete con ese número de compilación.')
verifyMasBuild(plan)

const profiles = [
  { app, bundleId: manifest.config.appBundleId, source: MAS_APP_PROFILE },
  { app: intents, bundleId: manifest.config.appBundleId + '.Intents', source: MAS_INTENTS_PROFILE },
]
for (const { app, source } of profiles) {
  if (!source || !isAbsolute(source)) throw new Error('Indica las rutas absolutas MAS_APP_PROFILE y MAS_INTENTS_PROFILE.')
  if (existsSync(join(app, 'Contents', 'embedded.provisionprofile'))) {
    throw new Error('La compilación ya lleva un perfil. Vuelve a empaquetar en otro MAC_OUT_DIR.')
  }
}

// Installer certificates are omitted by the codesigning policy filter.
const identities = execFileSync('/usr/bin/security', ['find-identity', '-v'], { encoding: 'utf8' })
const kind = development ? 'development' : 'distribution'
const identity = selectMasIdentity(identities, process.env.MAS_APP_IDENTITY, kind, team)
const installer = development ? null : selectMasIdentity(identities, process.env.MAS_INSTALLER_IDENTITY, 'installer', team)
for (const { source, bundleId } of profiles) {
  const xml = execFileSync('/usr/bin/security', ['cms', '-D', '-i', source], { encoding: 'utf8' })
  validateProfile(plist.parse(xml), { bundleId, team, identity, development })
}

const binaries = executablePaths(app)
const stage = mkdtempSync(join(tmpdir(), 'facturamas-mas-sign-'))
try {
  const files = {}
  for (const [name, permissions] of Object.entries(masEntitlements(team, manifest.config.appBundleId))) {
    files[name] = join(stage, name + '.entitlements')
    writeFileSync(files[name], plist.build(permissions))
  }
  for (const { app, source } of profiles) {
    copyFileSync(source, join(app, 'Contents', 'embedded.provisionprofile'), constants.COPYFILE_EXCL)
  }
  writeInfo(app, { ...readInfo(app), ElectronTeamID: team })
  await sign({
    app, platform: 'mas', type: kind, identity: identity.hash,
    // Both targets have explicit, distinct profiles and entitlements.
    preAutoEntitlements: false, preEmbedProvisioningProfile: false,
    binaries: [intents],
    ignore: file => !binaries.has(file) && !/\.(app|framework|appex)$/.test(file),
    optionsForFile(file) {
      let entitlements = []
      if (file === app) entitlements = files.app
      else if (file === intents || file.startsWith(intents + '/')) entitlements = files.intents
      else if (file.startsWith(join(app, 'Contents', 'Helpers') + '/')) entitlements = files.native
      else if (file.endsWith('.app') || file.includes('/Contents/MacOS/')) entitlements = files.electron
      return { entitlements, hardenedRuntime: true, ...(development ? { timestamp: 'none' } : {}) }
    },
  })
} finally {
  rmSync(stage, { recursive: true, force: true })
}

// Check every nested executable, including the three command-line tools.
const requirement = `anchor apple generic and certificate leaf[subject.OU] = "${team}"`
for (const file of [app, intents, ...binaries]) {
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R=' + requirement, file])
}
if (development) {
  console.log('Aplicación MAS firmada para pruebas de desarrollo:', app)
} else {
  execFileSync('/usr/bin/productbuild', ['--sign', installer.name, '--component', app, '/Applications', pkg], { stdio: 'inherit' })
  const check = execFileSync('/usr/sbin/pkgutil', ['--check-signature', pkg], { encoding: 'utf8' })
  if (!check.includes(installer.name)) throw new Error('No se pudo confirmar la identidad del instalador.')
  console.log('Paquete firmado para su validación en App Store Connect:', pkg)
}
