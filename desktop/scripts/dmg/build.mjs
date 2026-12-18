import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import manifest from '../../package.json' with { type: 'json' }
import { developerId } from './identity.mjs'
import { verifyApp, verifyBuild, verifyImage } from './verify.mjs'

const here = import.meta.dirname
const desktop = resolve(here, '../..')
const local = process.argv[2] === '--local'
if (process.argv.length !== (local ? 3 : 2)) throw new Error('Única opción admitida para la prueba local --local')
const { hash, teamId } = local ? { hash: '-', teamId: '-' } : developerId()
const { version, config } = manifest
const source = resolve(process.env.MAC_APP_PATH || join(process.env.MAC_OUT_DIR || 'out', 'Facturamas-darwin-arm64/Facturamas.app'))
const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { stdio: 'inherit', env })
run('codesign', ['--verify', '--strict', '--deep', source])
verifyBuild(source)

// Preserve the installed application, the original build and all previous images.
const out = join(desktop, 'out')
mkdirSync(out, { recursive: true })
const stage = mkdtempSync(join(out, (local ? 'preview-' : 'distribution-') + version + '-'))
const app = join(stage, 'Facturamas.app')
const image = join(stage, 'Facturamas-' + version + '-arm64' + (local ? '-local' : '') + '.dmg')
run('ditto', [source, app])
const licenses = join(app, 'Contents/Resources/Licenses')
mkdirSync(licenses, { recursive: true })
copyFileSync(join(desktop, '../LICENSE'), join(licenses, 'Facturamas.txt'))
copyFileSync(join(dirname(source), 'LICENSE'), join(licenses, 'Electron.txt'))
copyFileSync(join(dirname(source), 'LICENSES.chromium.html'), join(licenses, 'LICENSES.chromium.html'))

run(process.execPath, [join(here, '../sign-mac.mjs')], {
  ...process.env, MAC_APP_PATH: app, MAC_CODESIGN_IDENTITY: hash,
})
verifyApp(app, teamId)
const temp = mkdtempSync(join(tmpdir(), 'facturamas-dmg-'))
try {
  const python = join(temp, 'python')
  const background = join(temp, 'background')
  run('/usr/bin/python3', ['-m', 'pip', 'install', '--disable-pip-version-check', '--target', python,
    '--require-hashes', '--only-binary=:all:', '-r', join(here, 'requirements.txt')])
  run('xcrun', ['swift', join(here, 'background.swift'), background, version])
  run('/usr/bin/python3', ['-m', 'dmgbuild', '-s', join(here, 'layout.py'), '-Dapp=' + app,
    '-Dicon=' + join(desktop, 'assets/app.icns'), '-Dbackground=' + background + '.png', 'Facturamas', image],
    { ...process.env, PYTHONPATH: python, PYTHONNOUSERSITE: '1' })
} finally {
  rmSync(temp, { recursive: true, force: true })
}
run('codesign', ['--sign', hash, local ? '--timestamp=none' : '--timestamp', '--identifier', config.appBundleId + '.dmg', image])
verifyImage(image, teamId)
console.log(local ? 'Prueba local con firma ad hoc. No distribuir.' : 'DMG firmado. Falta la notarización de Apple.')
console.log(image)
