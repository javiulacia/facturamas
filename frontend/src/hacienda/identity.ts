export interface Certificate {
  holder: string
  issuer: string
  taxId?: string
  represented?: string
  representedTaxId?: string
  expiresAt: string
  status: 'valid' | 'expired' | 'notYetValid'
  match: 'holder' | 'represented' | 'mismatch' | 'unknown'
}
type Check = { code: string; at: string }
export interface IdentityView {
  revision: string
  linked: boolean
  certificate?: Certificate
  problem?: string
  results?: { local: Check; network: Check; identity: { code: 'manual'; at: string } }
}

type Reply = IdentityView | { error: string }
export type IdentityAction = 'select' | 'import' | 'check' | 'unlink'
export type HaciendaBridge = {
  inspect: (profile: string) => Promise<Reply>
  leave: () => void
} & Record<IdentityAction, (profile: string, revision: string) => Promise<Reply>>

export function issue(code: string) {
  const messages: Record<string, string> = {
    cancelled: 'Operación cancelada. Puedes volver a intentarlo.',
    denied: 'Acceso denegado. Revisa los permisos y el desbloqueo del Llavero.',
    notFound: 'La identidad ya no está disponible en este Mac. Vuelve a seleccionarla.',
    noPrivateKey: 'Falta la clave privada. Selecciona una identidad completa.',
    wrongPassword: 'No se ha podido abrir el fichero. Comprueba su contraseña.',
    invalidFile: 'El archivo no contiene una identidad PKCS#12 válida. Comprueba el formato.',
    ambiguous: 'El archivo contiene varias identidades. Utiliza un archivo con una sola.',
    duplicate: 'Ya existe un elemento en el Llavero. Usa «Seleccionar del Llavero» y verifica su identidad.',
    session: 'Desbloquea Facturamas y vuelve a abrir Hacienda en el perfil activo.',
    stale: 'Ha cambiado la selección o el perfil. Actualiza el certificado.',
    busy: 'Ya hay una operación en curso. Espera a que termine.',
  }
  return messages[code] ?? 'No se ha podido acceder al certificado. Revisa el Llavero y vuelve a intentarlo.'
}

export function localStatus(code: string) {
  switch (code) {
    case 'unlinked': return 'Sin vincular. Selecciona un certificado para completar la prueba.'
    case 'trusted': return 'Clave accesible, certificado vigente y confianza local válida. Continúa en la sede.'
    case 'untrusted': return 'Sin confianza local. Revisa la cadena del certificado en el Llavero.'
    case 'unknown': return 'No se pudo evaluar la confianza. Comprueba la cadena en el Llavero.'
    case 'expired': return 'Certificado caducado. Renueva y vincula la nueva identidad.'
    case 'notYetValid': return 'Aún no es válido. Revisa la fecha de inicio y el reloj del Mac.'
    default: return issue(code)
  }
}

export function networkStatus(code: string) {
  switch (code) {
    case 'reachable': return 'La sede pública responde con TLS válido. Verifica tu acceso en el navegador.'
    case 'timeout': return 'Tiempo de espera agotado. Vuelve a probar en unos minutos.'
    case 'tls': return 'No se ha validado la conexión TLS. Comprueba la fecha y la red del Mac.'
    case 'redirect': return 'Se ha detenido una redirección. Revisa el acceso a la sede en el navegador.'
    case 'accessDenied': return 'La sede denegó la petición pública. Comprueba el acceso desde el navegador.'
    case 'http': return 'La sede ha devuelto un error. Vuelve a probar más tarde.'
    default: return 'Sin conexión con la sede. Revisa la red y vuelve a probar.'
  }
}
