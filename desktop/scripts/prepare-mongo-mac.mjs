import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import manifest from '../package.json' with { type: 'json' }

const version = manifest.config.macMongoVersion
const url = `https://fastdl.mongodb.org/osx/mongodb-macos-arm64-${version}.tgz`
const sha256 = '8b1140dd745c23acafb812012fac3ff559c593065db631a5bec3dbafaf8dd1c2'
const notices = ['LICENSE-Community.txt', 'MPL-2', 'README', 'THIRD-PARTY-NOTICES']
const mongoFiles = ['mongod', ...notices]

// Only the verified distribution is a build input. Never consult the user's
// MongoDB cache, database or executable search path.
export async function prepareMongo(destination) {
  const stage = await mkdtemp(join(tmpdir(), 'facturamas-mongo-'))
  try {
    const archive = join(stage, 'mongodb.tgz')
    if (process.env.MAC_MONGODB_TGZ) {
      await copyFile(process.env.MAC_MONGODB_TGZ, archive)
    } else {
      execFileSync('/usr/bin/curl', [
        '--fail', '--show-error', '--silent', '--retry', '2', '--output', archive, url,
      ], { stdio: 'inherit' })
    }

    const hash = createHash('sha256')
    for await (const chunk of createReadStream(archive)) hash.update(chunk)
    if (hash.digest('hex') !== sha256) throw Error(`SHA-256 incorrecto para MongoDB ${version}.`)

    const root = `mongodb-macos-aarch64--${version}`
    execFileSync('/usr/bin/tar', [
      '-xzf', archive, '-C', stage, `${root}/bin/mongod`, ...notices.map(file => `${root}/${file}`),
    ])
    await mkdir(destination, { recursive: true })
    for (const file of mongoFiles) {
      const source = file === 'mongod' ? 'bin/mongod' : file
      await copyFile(join(stage, root, source), join(destination, file))
    }
    await chmod(join(destination, 'mongod'), 0o755)
    await writeFile(join(destination, 'SOURCE.txt'), [
      `MongoDB Community Server ${version} · macOS arm64 · SSPL v1`,
      `https://github.com/mongodb/mongo/tree/r${version}`,
      `https://github.com/mongodb/mongo/archive/refs/tags/r${version}.tar.gz`,
      url, `SHA-256  ${sha256}`,
      'The bundled mongod executable is re-signed when packaging Facturamas.',
      'See LICENSE-Community.txt, MPL-2, README and THIRD-PARTY-NOTICES in this directory.',
      '',
    ].join('\n'))
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
