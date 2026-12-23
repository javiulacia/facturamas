import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import plist from 'plist'
import manifest from '../package.json' with { type: 'json' }
import { prepareMongo } from './prepare-mongo-mac.mjs'
import { verifyBuild } from './dmg/verify.mjs'

const category = 'public.app-category.business'
const nativeTools = ['facturamas-assistant', 'facturamas-backend', 'facturamas-hacienda']
const infoPath = bundle => join(bundle, 'Contents', 'Info.plist')

export function masBuild({ MAC_OUT_DIR, MAS_BUILD_NUMBER: build } = process.env) {
  if (!MAC_OUT_DIR?.trim()) throw new Error('Indica un MAC_OUT_DIR nuevo para la compilación MAS.')
  if (!/^[1-9]\d*$/.test(build) || !Number.isSafeInteger(Number(build))) {
    throw new Error('MAS_BUILD_NUMBER debe ser un entero positivo.')
  }
  const out = resolve(MAC_OUT_DIR)
  const dir = join(out, 'Facturamas-mas-arm64')
  const app = join(dir, 'Facturamas.app')
  const intents = join(app, 'Contents', 'Extensions', 'FacturamasIntents.appex')
  const pkg = join(out, `Facturamas-${manifest.version}-${build}-mas-arm64.pkg`)
  return { out, dir, app, intents, pkg, build }
}

export function checkMasFrontend(directory) {
  for (const file of readdirSync(directory).filter(name => name.endsWith('.js'))) {
    if (/facturamas\.es\/version\.json|facturamas\.dismissedVersion/.test(readFileSync(join(directory, file), 'utf8'))) {
      throw new Error('La interfaz incluye el aviso del DMG. Vuelve a compilar con VITE_MAC_APP_STORE=1.')
    }
  }
}

export function masOptions({ out, dir, build }, frontend = 'frontend-dist/assets') {
  if (existsSync(dir)) throw new Error('La carpeta de la aplicación MAS ya existe. Usa otro MAC_OUT_DIR.')
  checkMasFrontend(frontend)
  return {
    out, platform: 'mas', overwrite: false, buildVersion: build, appCategoryType: category,
    // Verify even a previously cached MAS runtime against the locked Electron package.
    download: {
      cacheRoot: process.env.electron_config_cache,
      checksums: JSON.parse(readFileSync(new URL(import.meta.resolve('electron/checksums.json')), 'utf8')),
    },
    // Drop the unused stock login helper from the newly extracted runtime.
    afterExtract: [async ({ buildPath }) => {
      rmSync(join(buildPath, 'Electron.app/Contents/Library/LoginItems'), { recursive: true, force: true })
    }],
  }
}

export function readInfo(bundle) {
  return plist.parse(execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', infoPath(bundle)], { encoding: 'utf8' }))
}

export function writeInfo(bundle, data) {
  writeFileSync(infoPath(bundle), plist.build(data))
}

export function verifyMasBuild({ app, intents, build }) {
  const root = join(app, 'Contents')
  if (!lstatSync(app).isDirectory() || !lstatSync(intents).isDirectory() ||
      existsSync(join(root, 'Frameworks', 'Squirrel.framework')) || existsSync(join(root, 'Library', 'LoginItems'))) {
    throw new Error('Se requiere una compilación de Electron MAS de Facturamas.')
  }
  verifyBuild(app)
  const info = readInfo(app)
  const extension = readInfo(intents)
  const frameworks = join(root, 'Frameworks')
  const ids = readdirSync(frameworks).filter(name => name.endsWith('.app'))
    .map(name => readInfo(join(frameworks, name)).CFBundleIdentifier)
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Revisa los identificadores de los helpers de Electron.')
  if (info.LSApplicationCategoryType !== category || info.CFBundleVersion !== build ||
      extension.CFBundleIdentifier !== manifest.config.appBundleId + '.Intents' ||
      extension.CFBundleShortVersionString !== manifest.version || extension.CFBundleVersion !== build) {
    throw new Error('Comprueba la categoría, el identificador de App Intents y el número de compilación MAS.')
  }
  for (const tool of [...nativeTools, 'mongod']) {
    const file = join(root, 'Helpers', tool)
    if (!lstatSync(file).isFile()) throw new Error('Falta el ejecutable de ' + tool)
    execFileSync('/usr/bin/lipo', ['-verify_arch', 'arm64', file])
  }
}

// Keep native executables in code directories and their notices in Resources.
export async function finishMasBuild(plan) {
  const { dir, app, intents } = plan
  if (!existsSync(intents)) throw new Error('Se necesita Xcode completo para empaquetar App Intents.')
  const root = join(app, 'Contents')
  const helpers = join(root, 'Helpers')
  const licenses = join(root, 'Resources', 'Licenses')
  mkdirSync(helpers, { recursive: true })
  mkdirSync(licenses, { recursive: true })
  for (const name of nativeTools) copyFileSync(join('bin', name), join(helpers, name))
  const mongo = join(licenses, 'MongoDB')
  await prepareMongo(mongo)
  renameSync(join(mongo, 'mongod'), join(helpers, 'mongod'))
  copyFileSync(join(import.meta.dirname, '../../LICENSE'), join(licenses, 'Facturamas.txt'))
  copyFileSync(join(dir, 'LICENSE'), join(licenses, 'Electron.txt'))
  copyFileSync(join(dir, 'LICENSES.chromium.html'), join(licenses, 'LICENSES.chromium.html'))

  const info = readInfo(app)
  // Electron Packager gives the four macOS helper apps the same identifier.
  for (const suffix of ['Renderer', 'Plugin', 'GPU']) {
    const helper = join(root, 'Frameworks', `Facturamas Helper (${suffix}).app`)
    const metadata = readInfo(helper)
    metadata.CFBundleIdentifier = info.CFBundleIdentifier + '.helper.' + suffix
    writeInfo(helper, metadata)
  }
  for (const key of ['NSAudioCaptureUsageDescription', 'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription', 'NSCameraUsageDescription', 'NSMicrophoneUsageDescription']) {
    delete info[key]
  }
  info.NSAppTransportSecurity = { NSAllowsLocalNetworking: true }
  info.CFBundleDevelopmentRegion = 'es'
  info.CFBundleSupportedPlatforms = ['MacOSX']
  writeInfo(app, info)
  verifyMasBuild(plan)
  console.log('Facturamas MAS preparada para firma:', app)
}
