import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const name = 'FacturamasIntents'
const target = 'arm64-apple-macosx14.0'

// ITMS-90898 checks LC_MAIN, not just the presence of the Foundation import.
export function verifyIntentsEntryPoint(commands, symbols) {
  const text = commands.match(/segname __TEXT\s+vmaddr (0x[\da-f]+)\s+vmsize \S+\s+fileoff (\d+)/i)
  const offset = commands.match(/cmd LC_MAIN\s+cmdsize \d+\s+entryoff (\d+)/)
  const stubs = symbols.split('Indirect symbols for (__TEXT,__stubs)')[1]?.split('Indirect symbols for')[0]
  const stub = stubs?.match(/^\s*(0x[\da-f]+)\s+\d+\s+_NSExtensionMain\s*$/im)
  if (!text || !offset || !stub || BigInt(text[1]) + BigInt(offset[1]) - BigInt(text[2]) !== BigInt(stub[1])) {
    throw new Error('ITMS-90898: FacturamasIntents debe arrancar en _NSExtensionMain.')
  }
}

// Command Line Tools alone don't ship the App Intents metadata processor.
export function buildMacIntents(appPath, { version, config }, buildNumber = version) {
  const xcode = '/Applications/Xcode.app/Contents/Developer'
  const developer = process.env.DEVELOPER_DIR || (existsSync(xcode) ? xcode : execFileSync('xcode-select', ['-p'], { encoding: 'utf8' }).trim())
  const toolchain = join(developer, 'Toolchains/XcodeDefault.xctoolchain')
  if (!existsSync(join(toolchain, 'usr/bin/appintentsmetadataprocessor'))) {
    console.warn('Se requiere Xcode para incluir App Intents. Los enlaces de Atajos siguen disponibles.')
    return
  }

  const root = resolve(appPath, 'Contents', 'Extensions', name + '.appex', 'Contents')
  const resources = join(root, 'Resources')
  const source = resolve(import.meta.dirname, '..', 'native', 'intents', name + '.swift')
  const temp = mkdtempSync(join(tmpdir(), 'facturamas-intents-'))
  const env = { ...process.env, DEVELOPER_DIR: developer }
  const run = (...args) => execFileSync('xcrun', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
  try {
    mkdirSync(resources, { recursive: true })
    mkdirSync(join(root, 'MacOS'), { recursive: true })
    const sdk = run('--sdk', 'macosx', '--show-sdk-path')
    const build = execFileSync('plutil', ['-extract', 'ProductBuildVersion', 'raw', '-o', '-', resolve(developer, '../version.plist')], { encoding: 'utf8' }).trim()
    const protocols = join(temp, 'protocols.json')
    const constants = join(temp, name + '.swiftconstvalues')
    writeFileSync(protocols, JSON.stringify(['AppIntent', 'AppShortcutsProvider']))
    writeFileSync(join(temp, 'source.list'), source + '\n')
    writeFileSync(join(temp, 'const.list'), constants + '\n')
    const executable = join(root, 'MacOS', name)
    run('swiftc', '-parse-as-library', '-target', target, '-sdk', sdk, '-module-name', name, '-application-extension', '-O',
      '-Xlinker', '-e', '-Xlinker', '_NSExtensionMain',
      '-Xfrontend', '-emit-const-values-path', '-Xfrontend', constants,
      '-Xfrontend', '-const-gather-protocols-file', '-Xfrontend', protocols, source, '-o', executable)
    verifyIntentsEntryPoint(run('otool', '-l', executable), run('otool', '-Iv', executable))
    run('appintentsmetadataprocessor', '--output', resources, '--toolchain-dir', toolchain, '--module-name', name,
      '--sdk-root', sdk, '--xcode-version', build, '--platform-family', 'macOS', '--deployment-target', '14.0',
      '--target-triple', target, '--source-file-list', join(temp, 'source.list'), '--swift-const-vals-list', join(temp, 'const.list'),
      '--force', '--deployment-aware-processing')
    const metadata = JSON.parse(readFileSync(join(resources, 'Metadata.appintents', 'extract.actionsdata'), 'utf8'))
    if (metadata.autoShortcuts?.length !== 4 || Object.keys(metadata.actions).length !== 4) {
      throw new Error('El paquete de Atajos de Facturamas está incompleto.')
    }
    const info = {
      CFBundleDevelopmentRegion: 'es', CFBundleDisplayName: 'Facturamas', CFBundleExecutable: name,
      CFBundleIdentifier: config.appBundleId + '.Intents', CFBundleName: name,
      CFBundlePackageType: 'XPC!', CFBundleShortVersionString: version, CFBundleVersion: buildNumber,
      CFBundleInfoDictionaryVersion: '6.0', CFBundleSupportedPlatforms: ['MacOSX'], LSMinimumSystemVersion: '14.0',
      EXAppExtensionAttributes: { EXExtensionPointIdentifier: 'com.apple.appintents-extension' },
    }
    execFileSync('plutil', ['-convert', 'xml1', '-o', join(root, 'Info.plist'), '-'], { input: JSON.stringify(info) })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
