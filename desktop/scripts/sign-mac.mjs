import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { sign } from '@electron/osx-sign'
import { executablePaths } from './dmg/verify.mjs'

const appPath = resolve(process.env.MAC_APP_PATH || join(process.env.MAC_OUT_DIR || 'out', 'Facturamas-darwin-arm64/Facturamas.app'))
const bin = join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'bin')
const mongod = join(bin, 'mongodb', 'mongod')
const binaries = [join(bin, 'facturamas-backend'), join(bin, 'facturamas-assistant'), join(bin, 'facturamas-hacienda'), mongod]
const intents = join(appPath, 'Contents', 'Extensions', 'FacturamasIntents.appex')
const entitlements = resolve(import.meta.dirname, '..', 'native', 'Intents.entitlements')
const hasIntents = existsSync(intents)
const identity = process.env.MAC_CODESIGN_IDENTITY

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  })

  if (result.status !== 0) {
    process.exit(result.status || 1)
  }
}

if (!existsSync(appPath)) {
  console.error(`No se encontro la app macOS en ${appPath}`)
  process.exit(1)
}

if (identity) {
  // The DMG preview exercises the same signing order and hardened runtime locally.
  const local = identity === '-'
  const executable = executablePaths(appPath)
  await sign({
    app: appPath, identity, type: 'distribution', platform: 'darwin',
    identityValidation: !local,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    // osx-sign discovers Mach-O files, apps and frameworks, but not .appex bundles.
    binaries: hasIntents ? [intents] : [],
    // Data files such as .pak and .asar are sealed by their enclosing bundle.
    ignore: file => !executable.has(file) && !/\.(app|framework|appex)$/.test(file),
    optionsForFile(file) {
      const options = { hardenedRuntime: true, ...(local ? { timestamp: 'none' } : {}) }
      if (file === intents || file.startsWith(intents + '/')) return { ...options, entitlements }
      if (file === mongod) {
        return { ...options, entitlements: ['com.apple.security.cs.allow-unsigned-executable-memory'] }
      }
      // Only Electron needs V8 JIT. Native services and shared libraries need no exceptions.
      const electron = file.endsWith('.app') || file.includes('/Contents/MacOS/')
      return { ...options, entitlements: electron ? ['com.apple.security.cs.allow-jit'] : [] }
    },
  })
} else {
  console.warn('MAC_CODESIGN_IDENTITY no definido. Usando firma local ad-hoc para desarrollo.')
  for (const binary of binaries) run('codesign', ['--force', '--sign', '-', '--timestamp=none', binary])
  if (hasIntents) run('codesign', ['--force', '--sign', '-', '--timestamp=none', '--entitlements', entitlements, intents])
  run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', appPath])
}

for (const binary of binaries) run('codesign', ['--verify', '--strict', binary])
if (hasIntents) run('codesign', ['--verify', '--strict', intents])
run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
