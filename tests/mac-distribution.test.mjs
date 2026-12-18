import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import manifest from '../desktop/package.json' with { type: 'json' }
import { selectDeveloperId } from '../desktop/scripts/dmg/identity.mjs'
import { verifyBuild, verifyImage } from '../desktop/scripts/dmg/verify.mjs'

const first = 'A'.repeat(40)
const second = 'B'.repeat(40)
const teamId = 'ABCDE12345'
const name = 'Developer ID Application: Example (EU) (' + teamId + ')'
const other = '  1) ' + first + ' "Apple Development: Example (ABCDE12345)"\n' +
  '  2) ' + second + ' "Developer ID Installer: Example (ABCDE12345)"\n'
const one = other + '  3) ' + first + ' "' + name + '"\n'
const multiple = one + '  4) ' + second + ' "' + name + '"\n'

test('distribution requires a Developer ID Application identity', () => {
  for (const list of ['', other]) assert.throws(() => selectDeveloperId(list), /Developer ID Application/)
  assert.deepEqual(selectDeveloperId(one), { hash: first, name, teamId })
  assert.equal(selectDeveloperId(one, name).hash, first)
  for (const invalid of ['-', 'Example', 'Developer ID Application', second]) {
    assert.throws(() => selectDeveloperId(one, invalid), /Developer ID Application/)
  }
})

test('renewed certificates with identical names require an exact fingerprint', () => {
  assert.throws(() => selectDeveloperId(multiple), /varias identidades/)
  assert.throws(() => selectDeveloperId(multiple, name), /varias identidades/)
  assert.equal(selectDeveloperId(multiple, second.toLowerCase()).hash, second)
})

test('ad hoc verification cannot approve a notarized DMG', () => {
  assert.throws(() => verifyImage('local.dmg', '-', true), /firma local/)
  assert.throws(() => verifyImage('invalid.dmg', 'bad', true), /equipo/)
})

test('a renamed app with a different bundle ID or version cannot be distributed', { skip: process.platform !== 'darwin' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'facturamas-test-dmg-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = join(root, 'Facturamas.app')
  mkdirSync(join(app, 'Contents'), { recursive: true })
  const info = { CFBundleIdentifier: manifest.config.appBundleId, CFBundleShortVersionString: manifest.version }
  for (const change of [{ CFBundleIdentifier: 'com.example.other' }, { CFBundleShortVersionString: '0.0.0' }]) {
    writeFileSync(join(app, 'Contents/Info.plist'), JSON.stringify({ ...info, ...change }))
    assert.throws(() => verifyBuild(app), /identificador y la versión/)
  }
})
