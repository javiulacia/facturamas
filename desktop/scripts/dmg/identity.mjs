import { execFileSync } from 'node:child_process'

export function selectDeveloperId(output, requested) {
  const pattern = /\b([A-F0-9]{40})\s+"(Developer ID Application: .+ \(([A-Z0-9]{10})\))"/g
  const matches = Array.from(output.matchAll(pattern), ([, hash, name, teamId]) => ({ hash, name, teamId }))
    .filter(({ hash, name }) => !requested || requested === name || requested.toUpperCase() === hash)
  if (matches.length !== 1) {
    throw new Error(matches.length
      ? 'Hay varias identidades. Indica la huella exacta en MAC_CODESIGN_IDENTITY.'
      : 'Se necesita una identidad Developer ID Application válida con su clave privada en el Llavero.')
  }
  return matches[0]
}

export function developerId() {
  const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
  return selectDeveloperId(identities, process.env.MAC_CODESIGN_IDENTITY)
}
