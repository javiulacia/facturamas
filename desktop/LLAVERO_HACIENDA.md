# Certificado de Hacienda en macOS

Revisión del 23 de diciembre de 2026. La [guía de Hacienda](../HACIENDA.md) explica el calendario y la diferencia entre acceso local, conectividad e identificación ante la AEAT.

## Vincular una identidad

En **Configuración → Hacienda**, comprueba primero el perfil activo.

- **Seleccionar del Llavero** abre un selector nativo con identidades que combinan un certificado y una clave privada. Elige la identidad expresamente, incluso si solo hay una. Contrasta el titular, el emisor, la caducidad y los primeros doce caracteres de la huella SHA-256 con los que muestra Acceso a Llaveros.
- **Importar .p12 o .pfx** abre el selector de archivos de macOS. Elige un archivo protegido por contraseña, de hasta 8 MiB, que contenga una sola identidad. Introduce la contraseña en el campo seguro del diálogo nativo y revisa la vista previa. Solo al confirmar se añade al Llavero local la identidad con su clave y los certificados de la cadena. Conserva el archivo original en un lugar seguro.
- **Cambiar o desvincular** afecta al vínculo del perfil. Las identidades continúan en el Llavero. Si cambias de Mac, renuevas el certificado, lo eliminas o deja de estar disponible, selecciona de nuevo la identidad. Revisa antes el Llavero si se interrumpió una importación ya confirmada.

Desde macOS 15, [la opción de importación en memoria de Apple](https://developer.apple.com/documentation/security/ksecimporttomemoryonly) permite detectar la ausencia de clave antes de guardar. En macOS 14 se usa [SecItemImport](https://developer.apple.com/documentation/security/secitemimport%28_%3A_%3A_%3A_%3A_%3A_%3A_%3A_%3A%29) sin destino para previsualizar el certificado. En este sistema la vista previa puede omitir la clave incluso si existe. El diálogo avisa de que, tras confirmar, un archivo sin clave podría añadir un certificado público sin crear un vínculo. Si se detectan varias identidades o varios posibles titulares, usa un archivo individual.

## Qué comprueba cada operación

La selección y la inspección leen los datos del certificado. El [perfil de certificados de representación de la FNMT](https://www.sede.fnmt.gob.es/documents/10445900/10575386/perfiles_certificados_ac_representacion.pdf) distingue la persona y la organización. Para contrastar el NIF se consultan los campos estructurados del sujeto `serialNumber` y `organizationIdentifier`, incluidos los prefijos españoles `IDCES-` y `VATES-`. Solo se muestran los últimos cuatro caracteres. Sin identificadores reconocibles, la comparación queda sin determinar. El nombre de la organización por sí solo no demuestra representación. **Una coincidencia de NIF tampoco acredita poderes.**

Al pulsar **Probar conexión con la AEAT**, la parte local verifica las fechas y pide a macOS [evaluar la confianza](https://developer.apple.com/documentation/security/sectrustevaluatewitherror%28_%3A_%3A%29) para autenticación de cliente TLS. Se bloquean las descargas de certificados intermedios y la consulta de revocación por red. El sistema puede considerar información en caché, por lo que la revocación actual queda sin comprobar. Una cadena incompleta puede impedir la validación. Comprueba el emisor y la cadena con el prestador del certificado antes de continuar.

Solo con vigencia y confianza correctas se solicita [acceso a la clave privada](https://developer.apple.com/documentation/security/secidentitycopyprivatekey%28_%3A_%3A%29). macOS puede pedir permiso o un PIN. El auxiliar genera un reto aleatorio de un solo uso, lo firma localmente y verifica la firma con la clave pública del certificado. Esta operación permite detectar también un permiso denegado al usar la clave. Admite RSA y ECDSA con SHA-256. El reto y su firma se descartan en el proceso. Ningún documento se firma y ningún certificado se adjunta a la comprobación de conectividad. El acceso a la sede sigue pendiente de comprobación manual.

## Límites entre procesos

`facturamas-hacienda` se ejecuta una vez por operación. Recibe un objeto JSON por entrada estándar con `operation`, `taxId` y, únicamente para `inspect` y `check`, `reference`. Los únicos otros comandos son `select` e `import`. Rechaza argumentos adicionales, campos desconocidos y mensajes mayores de 10 KiB. El fichero, la contraseña, la clave privada y la lista de identidades quedan en el proceso nativo. Se excluyen del protocolo IPC, del servicio Go, de MongoDB, de las copias de Facturamas, del asistente y de los registros.

El proceso principal guarda por perfil una referencia opaca que combina la [referencia persistente del Llavero](https://developer.apple.com/documentation/security/secitemcopymatching%28_%3A_%3A%29), la huella SHA-256 del certificado y una comprobación derivada del UUID de plataforma del Mac. El auxiliar no devuelve el UUID. La referencia solo localiza una identidad, los permisos siguen dependiendo del Llavero. Si falla la coincidencia del equipo, de la referencia o del certificado exacto, se exige volver a seleccionarlo. La interfaz recibe solo metadatos de la identidad confirmada y resultados acotados.

Se usa el Llavero local de archivos de macOS para compartir las identidades existentes con el entorno del usuario. Apple describe este comportamiento en [TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains), [Identidades](https://developer.apple.com/documentation/security/identities) e [Importar una identidad](https://developer.apple.com/documentation/security/importing-an-identity). El navegador puede usar su propio almacén de certificados y solicitar una elección independiente.

## Pruebas reproducibles en un Mac

Ejecuta estas comprobaciones desde `desktop/` con Xcode y Node disponibles.

```sh
npm run build:hacienda
npm run test:mac:hacienda
npm run test:mac
```

La prueba nativa crea certificados y archivos PKCS#12 ficticios en un directorio temporal privado y lo elimina al finalizar. Comprueba la lectura, el formato, la contraseña, el enmascarado, la vigencia y las referencias con identificadores de equipo simulados. Desde macOS 15 ejercita además una clave efímera en memoria y su rechazo con un certificado distinto. Se simulan las respuestas de confianza, permisos y cancelación. Las pruebas automáticas no abren paneles ni consultan o modifican el Llavero del usuario.

### Comprobación manual pendiente

1. Utiliza un perfil de prueba. En el selector del Llavero pulsa **Cancelar**. Comprueba que se conserva la selección anterior. Repite con una identidad elegida expresamente por ti. Revisa los datos antes de vincular.
2. Si dispones de un PKCS#12 de prueba, comprueba los avisos al introducir una contraseña errónea y al cancelar la confirmación. Solo confirma una importación si quieres conservar esa identidad en tu Llavero. Verifica en Acceso a Llaveros que aparece con su clave.
3. Prueba la conexión. Si macOS solicita permiso para la operación local, comprueba primero el efecto de denegarlo. Repite autorizándolo solo si procede. Comprueba el resultado local, la respuesta HTTPS y el estado pendiente de identificación por separado.
4. Cambia de perfil durante la prueba y verifica que sus resultados quedan aislados. Cambia de identidad o desvincúlala y comprueba que desaparece el resultado anterior. Verifica que el Llavero conserva la identidad.
5. Para comprobar un acceso real, abre la sede en el navegador del sistema y selecciona personalmente el certificado que corresponda. Contrasta el titular y el contribuyente en **Área personal → Mis datos censales → Mis obligaciones**. Anota en Facturamas solo la comprobación manual que hayas realizado.
