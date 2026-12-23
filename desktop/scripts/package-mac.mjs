import { lstatSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { packager } from '@electron/packager'
import manifest from '../package.json' with { type: 'json' }
import { buildMacIntents } from './build-intents-mac.mjs'
import { prepareMongo } from './prepare-mongo-mac.mjs'
import { finishMasBuild, masBuild, masOptions } from './mas-package.mjs'

const mas = process.argv[2] === '--mas'
if (process.argv.length !== (mas ? 3 : 2)) throw new Error('Única opción admitida: --mas')
const store = mas ? masBuild() : null

// Paths are relative to the project root, prefixed with "/" by Packager.
const resources = new Set([
  '', '/package.json', '/main.mjs', '/local-server.mjs', '/preload.cjs',
  '/assets', '/assets/app.png', '/bin', '/bin/facturamas-backend',
  '/mac', '/mac/access.mjs', '/mac/security.mjs', '/mac/window.mjs', '/mac/lock.html', '/mac/lock.cjs',
  '/bin/facturamas-assistant', '/mac/assistant.mjs', '/mac/assistant-links.mjs', '/mac/backups.mjs', '/mac/backup-scheduler.mjs', '/mac/icloud.mjs',
  '/mac/documents.mjs', '/mac/document-files.mjs',
  '/mac/aeat.mjs', '/mac/hacienda.mjs', '/bin/facturamas-hacienda',
  '/frontend-dist', '/frontend-dist/index.html', '/frontend-dist/accent.css',
  '/frontend-dist/assets', '/frontend-dist/brand', '/frontend-dist/brand/facturamas-icon.png',
  '/frontend-dist/brand/favicon-16.png', '/frontend-dist/brand/favicon-32.png',
  '/node_modules',
])

function include(file) {
  if (mas && file === '/bin') return false
  if (mas && /^\/mac\/[\w-]+\.mjs$/.test(file)) return true
  if (resources.has(file)) return true
  if (/^\/frontend-dist\/assets\/[\w-]+-[\w-]{8,}\.(js|css)$/.test(file)) return true
  // Packager prunes development dependencies. Keep runtime code, data and notices.
  if (!file.startsWith('/node_modules/') || file.includes('/.')) return false
  return lstatSync(`.${file}`).isDirectory() ||
    /\.[cm]?js$|\/(package\.json|mappingTable\.json|(?:license|notice|copyright)[^/]*)$/i.test(file)
}

const [destination] = await packager({
  dir: '.', name: 'Facturamas', platform: 'darwin', arch: 'arm64',
  appVersion: manifest.version, appBundleId: manifest.config.appBundleId,
  out: process.env.MAC_OUT_DIR || 'out', overwrite: true,
  ...(mas ? masOptions(store) : {}),
  icon: 'assets/app.icns', extendInfo: {
    LSMinimumSystemVersion: '14.0',
    CFBundleURLTypes: [{
      CFBundleURLName: manifest.config.appBundleId,
      CFBundleURLSchemes: ['facturamas'],
      CFBundleTypeRole: 'Editor',
    }],
  },
  asar: mas ? true : { unpackDir: 'bin' }, prune: true, ignore: file => !include(file),
  afterCopy: [async ({ buildPath }) => {
    // Keep the MongoDB executable out of the source tree.
    if (!mas) await prepareMongo(join(buildPath, 'bin', 'mongodb'))
    const { name, main, type, config, license, version } = manifest
    await writeFile(join(buildPath, 'package.json'), JSON.stringify({
      name, main, type, config, license, version,
    }))
  }],
})

if (!destination) throw new Error('Electron Packager no generó la aplicación.')
buildMacIntents(join(destination, 'Facturamas.app'), manifest, store?.build)
if (mas) await finishMasBuild(store)
