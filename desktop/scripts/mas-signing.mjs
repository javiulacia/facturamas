import { createHash } from 'node:crypto'

const certificates = {
  development: /^(?:Apple Development|Mac Developer): /,
  distribution: /^(?:Apple Distribution|3rd Party Mac Developer Application|Mac App Distribution): /,
  installer: /^(?:3rd Party Mac Developer Installer|Mac Installer Distribution): /,
}

// Use an exact name or fingerprint, never whichever identity the system finds first.
export function selectMasIdentity(output, requested, kind, team) {
  const matches = []
  for (const [, hash, name] of output.matchAll(/\b([A-F0-9]{40})\s+"([^"]+)"/g)) {
    if (name !== requested && hash !== requested?.toUpperCase()) continue
    if (!certificates[kind]?.test(name)) continue
    // Development certificates can display a personal ID. Verify their team via both profiles.
    if (kind !== 'development' && !name.endsWith('(' + team + ')')) continue
    matches.push({ hash, name })
  }
  if (matches.length !== 1) throw new Error(`Selecciona una identidad MAS válida y única para ${kind}.`)
  return matches[0]
}

export function validateProfile(profile, { team, bundleId, identity, development }) {
  const { Entitlements: allowed, DeveloperCertificates: certificates } = profile
  const error = reason => { throw new Error(`Perfil de ${bundleId}: ${reason}.`) }
  if (!profile.Platform?.includes('OSX') || profile.ProvisionsAllDevices ||
      development !== Boolean(profile.ProvisionedDevices?.length) ||
      (!development && (allowed?.['com.apple.security.get-task-allow'] || allowed?.['get-task-allow']))) {
    error('se necesita un perfil de macOS para ' + (development ? 'desarrollo' : 'App Store Connect'))
  }
  if (!(profile.ExpirationDate > new Date())) error('perfil caducado o sin fecha válida')
  if (!profile.TeamIdentifier?.includes(team) || allowed?.['com.apple.developer.team-identifier'] !== team) {
    error('el equipo no coincide')
  }
  const appId = allowed['com.apple.application-identifier']
  if (appId !== team + '.' + bundleId && !(development && appId === team + '.*')) {
    error('el identificador de aplicación no coincide')
  }
  // The keychain reports a certificate's SHA-1 fingerprint. Compare the public
  // certificates in the profile to that identifier before modifying the app.
  if (!certificates?.some(der => createHash('sha1').update(der).digest('hex').toUpperCase() === identity.hash)) {
    error('el certificado de firma no figura en el perfil')
  }
}

export function masEntitlements(team, bundleId) {
  const identifier = id => ({
    'com.apple.security.app-sandbox': true,
    'com.apple.application-identifier': team + '.' + id,
    'com.apple.developer.team-identifier': team,
  })
  const child = { 'com.apple.security.app-sandbox': true, 'com.apple.security.inherit': true }
  const jit = { 'com.apple.security.cs.allow-jit': true }
  return {
    app: {
      ...identifier(bundleId), ...jit,
      'com.apple.security.application-groups': [team + '.' + bundleId],
      'com.apple.security.network.client': true,
      'com.apple.security.network.server': true,
      'com.apple.security.files.user-selected.read-write': true,
      'com.apple.security.files.bookmarks.app-scope': true,
    },
    intents: identifier(bundleId + '.Intents'),
    electron: { ...child, ...jit },
    native: child,
  }
}
