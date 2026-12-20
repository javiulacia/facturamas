import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import manifest from '../desktop/package.json' with { type: 'json' }
import { archiveMetadata } from '../desktop/scripts/archive-mas.mjs'
import { verifyIntentsEntryPoint } from '../desktop/scripts/build-intents-mac.mjs'
import { masBuild, masOptions, verifyMasBuild } from '../desktop/scripts/mas-package.mjs'
import { masEntitlements, selectMasIdentity, validateProfile } from '../desktop/scripts/mas-signing.mjs'

const team = 'EXAMPLE123'

test('App Intents starts at the Foundation stub even when Swift defines _main', () => {
  const load = 'segname __TEXT\n vmaddr 0x100000000\n vmsize 0x4000\n fileoff 0\n' +
    'cmd LC_MAIN\n cmdsize 24\n entryoff 13616\n'
  const symbols = 'Indirect symbols for (__TEXT,__stubs) 70 entries\n0x0000000100003530   451 _NSExtensionMain\n'
  verifyIntentsEntryPoint(load, symbols)
  assert.throws(() => verifyIntentsEntryPoint(load.replace('13616', '8216'), symbols), /ITMS-90898/)
  assert.throws(() => verifyIntentsEntryPoint(load, symbols.replace('__stubs', '__got')), /ITMS-90898/)
  assert.throws(() => verifyIntentsEntryPoint('', symbols), /ITMS-90898/)
})
const bundleId = manifest.config.appBundleId
const cert = Buffer.from('public-test-certificate')
const hash = createHash('sha1').update(cert).digest('hex').toUpperCase()
const identity = { hash, name: 'Apple Distribution: Empresa (' + team + ')' }
const context = { identity, bundleId, team, development: false }
const entitlements = { 'com.apple.application-identifier': team + '.' + bundleId, 'com.apple.developer.team-identifier': team }
const profile = {
  Platform: ['OSX'], TeamIdentifier: [team], Entitlements: entitlements,
  ExpirationDate: new Date('2100-01-01'), DeveloperCertificates: [cert],
}

function temporaryDirectory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'facturamas-test-mas-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('MAS uses a separate output, checks the frontend and refuses to replace an app', t => {
  const out = temporaryDirectory(t)
  assert.throws(() => masBuild({ MAS_BUILD_NUMBER: '1' }), /MAC_OUT_DIR/)
  for (const build of [undefined, '0', '-1', '1.2', '01', '1/../../test']) {
    assert.throws(() => masBuild({ MAC_OUT_DIR: out, MAS_BUILD_NUMBER: build }), /MAS_BUILD_NUMBER/)
  }
  const plan = masBuild({ MAC_OUT_DIR: out, MAS_BUILD_NUMBER: '12' })
  assert.equal(plan.app, join(out, 'Facturamas-mas-arm64/Facturamas.app'))
  assert.equal(plan.pkg, join(out, 'Facturamas-' + manifest.version + '-12-mas-arm64.pkg'))
  const asset = join(out, 'index.js')
  writeFileSync(asset, 'https://facturamas.es/version.json')
  assert.throws(() => masOptions(plan, out), /VITE_MAC_APP_STORE/)
  writeFileSync(asset, 'test')
  const options = masOptions(plan, out)
  assert.equal(options.platform, 'mas')
  assert.equal(options.overwrite, false)
  assert.equal(options.buildVersion, '12')
  assert.equal(options.appCategoryType, 'public.app-category.business')
  assert.ok(Object.keys(options.download.checksums).some(name => /^electron-v[\d.]+-mas-arm64\.zip$/.test(name)))
  mkdirSync(plan.intents, { recursive: true })
  mkdirSync(join(plan.app, 'Contents/Frameworks/Squirrel.framework'), { recursive: true })
  assert.throws(() => masOptions(plan, out), /ya existe/)
  assert.throws(() => verifyMasBuild(plan), /Electron MAS/)
})

test('MAS certificate selection separates development, App Store, installer and direct distribution', () => {
  const installer = '3rd Party Mac Developer Installer: Empresa (' + team + ')'
  const developer = 'Apple Development: Persona (USERID1234)'
  const direct = 'Developer ID Application: Empresa (' + team + ')'
  const output = [identity.name, installer, developer, direct]
    .map((name, i) => `  ${i + 1}) ${i ? String(i).repeat(40) : hash} "${name}"`).join('\n')
  assert.deepEqual(selectMasIdentity(output, hash.toLowerCase(), 'distribution', team), identity)
  assert.equal(selectMasIdentity(output, installer, 'installer', team).name, installer)
  assert.equal(selectMasIdentity(output, developer, 'development', team).name, developer)
  assert.throws(() => selectMasIdentity(output, installer, 'installer', 'OTHER12345'))
  for (const invalid of ['-', '', 'Empresa', developer, installer, direct]) {
    assert.throws(() => selectMasIdentity(output, invalid, 'distribution', team))
  }
  assert.throws(() => selectMasIdentity(output + '\n' + output, identity.name, 'distribution', team))
})

test('both MAS profiles must authorize the target, certificate, team, platform and mode', () => {
  assert.doesNotThrow(() => validateProfile(profile, context))
  const extension = { ...context, bundleId: bundleId + '.Intents' }
  assert.throws(() => validateProfile(profile, extension), /identificador/)
  assert.doesNotThrow(() => validateProfile({
    ...profile, Entitlements: { ...entitlements, 'com.apple.application-identifier': team + '.' + extension.bundleId },
  }, extension))
  const development = { ...profile, ProvisionedDevices: ['test'] }
  assert.doesNotThrow(() => validateProfile(development, { ...context, development: true }))
  assert.throws(() => validateProfile(profile, { ...context, development: true }))
  for (const invalid of [
    development, { Platform: ['iOS'] }, { TeamIdentifier: ['OTHER12345'] }, { ExpirationDate: new Date(0) },
    { DeveloperCertificates: [Buffer.from('other-public-certificate')] }, { ProvisionsAllDevices: true },
    { Entitlements: { ...entitlements, 'com.apple.security.get-task-allow': true } },
    { Entitlements: { ...entitlements, 'com.apple.application-identifier': team + '.*' } },
  ]) assert.throws(() => validateProfile({ ...profile, ...invalid }, context))
})

test('only the main app requests the network and persistent file grants', () => {
  const { app, intents, native, electron } = masEntitlements(team, bundleId)
  for (const target of [app, intents, native, electron]) assert.equal(target['com.apple.security.app-sandbox'], true)
  assert.deepEqual(native, { 'com.apple.security.app-sandbox': true, 'com.apple.security.inherit': true })
  assert.deepEqual(electron, { ...native, 'com.apple.security.cs.allow-jit': true })
  assert.equal(app['com.apple.security.inherit'], undefined)
  assert.equal(intents['com.apple.application-identifier'], team + '.' + bundleId + '.Intents')
  assert.equal(intents['com.apple.security.inherit'], undefined)
  for (const permission of ['network.client', 'network.server', 'files.user-selected.read-write', 'files.bookmarks.app-scope']) {
    assert.equal(app['com.apple.security.' + permission], true)
    assert.equal(intents['com.apple.security.' + permission], undefined)
  }
  assert.doesNotMatch(JSON.stringify({ app, intents, native, electron }), /get-task-allow|temporary-exception|apple-events|device\.|allow-unsigned/)
})

test('MAS archive uses the signed development build and separates export from upload', () => {
  const info = {
    ElectronTeamID: team, CFBundleIconFile: 'electron.icns', CFBundleIdentifier: bundleId,
    CFBundleShortVersionString: manifest.version, CFBundleVersion: '17',
  }
  const developer = 'Apple Development: Persona (USERID1234)'
  const signature = `Authority=${developer}\nAuthority=Issuer\nTeamIdentifier=${team}\n`
  const data = archiveMetadata(info, team, signature)
  assert.equal(data.archive.ArchiveVersion, 2)
  assert.ok(data.archive.CreationDate instanceof Date)
  assert.deepEqual(data.archive.ApplicationProperties, {
    ApplicationPath: 'Applications/Facturamas.app', Architectures: ['arm64'],
    CFBundleIdentifier: bundleId, CFBundleShortVersionString: manifest.version, CFBundleVersion: '17',
    IconPaths: ['Applications/Facturamas.app/Contents/Resources/electron.icns'],
    SigningIdentity: developer, Team: team,
  })
  assert.deepEqual(data.export, {
    method: 'app-store-connect', teamID: team, signingStyle: 'automatic', destination: 'export',
    manageAppVersionAndBuildNumber: false, uploadSymbols: false,
  })
  assert.deepEqual(data.upload, { ...data.export, destination: 'upload' })
  assert.throws(() => archiveMetadata(info, team, signature.replace(developer, identity.name)), /Apple Development/)
  assert.throws(() => archiveMetadata(info, team, signature.replace(team, 'OTHER12345')), /MAS_TEAM_ID/)
  assert.throws(() => archiveMetadata({ ...info, ElectronTeamID: 'OTHER12345' }, team, signature), /MAS_TEAM_ID/)
  assert.throws(() => archiveMetadata({ ...info, CFBundleIconFile: '../icon.icns' }, team, signature), /icono/)
})
