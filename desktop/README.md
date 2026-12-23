# Facturamas Desktop

Aplicación de escritorio para macOS con Electron, interfaz React, servicio local Go y MongoDB.

## Cómo funciona

- Construye un frontend específico en `desktop/frontend-dist`
- Lanza un MongoDB embebido local
- Arranca el backend Go en local en `http://127.0.0.1:3001`
- Sirve el frontend desktop en `http://127.0.0.1:5174`
- Abre una ventana de Electron sobre esa versión

## Primer inicio en macOS

El paquete para Apple Silicon requiere macOS 14 o posterior. Una vez [instalada](#instalar-o-actualizar), abre Facturamas desde Aplicaciones. La aplicación incluye el servidor local de datos y puede crear el primer perfil sin conexión a internet.

Al desbloquear una instalación vacía aparece **Crea tu primer perfil**. Elige **Sociedad** o **Autónomo**, indica los datos de quien factura y revisa la serie sugerida. Pulsa **Crear perfil** para empezar a trabajar en el panel de inicio. El primer perfil queda activo y se utiliza por defecto. Los clientes, documentos y programaciones empiezan vacíos.

Si ya tienes una copia JSON, puedes elegir **Restaurar una copia** antes de crear un perfil. Tendrás que seleccionar el archivo y confirmar la operación. Las copias automáticas en iCloud Drive empiezan desactivadas.

Una actualización mantiene los perfiles existentes. Si falla la lectura de la lista de perfiles, la interfaz permite reintentar la conexión. El formulario inicial aparece únicamente cuando el servidor confirma que la lista está vacía.

## Pestañas y borradores

En **Clientes**, **Contactos** y **Programaciones**, abre una ficha desde su nombre o el lápiz. El listado queda en su pestaña con la búsqueda y el orden seleccionados. Usa **⌘K** para abrir directamente **Nuevo cliente**, **Nuevo contacto** o **Nueva programación**.

Guarda los cambios antes de salir con **⌘Q**. El aviso al cancelar una edición o cerrar una pestaña protege el borrador durante la sesión. Puedes consultar los [atajos y la navegación](https://github.com/javiulacia/facturamas/wiki/Espacio-de-trabajo) en la wiki.

## Acceso en macOS

En una instalación nueva, macOS solicita autorización antes de iniciar la base de datos y la API locales. Puedes usar Touch ID si está disponible o la contraseña del Mac en el diálogo del sistema. Si cancelas, la ventana permanece bloqueada.

Desde **Configuración → Seguridad** puedes [personalizar el bloqueo](../GUIA_RAPIDA.md#configurar-el-bloqueo) para todos los perfiles de esta cuenta en el Mac. Cada cambio requiere la autorización de macOS, también si se hace desde el menú **Facturamas → Bloquear tras inactividad**.

| Ajuste | Comportamiento |
| --- | --- |
| Inicio | Por defecto, se pide el método elegido. Si desactivas la petición, salir normalmente con la aplicación desbloqueada permite entrar directamente una vez. Tras un cierre forzado o inesperado, o si sales con la aplicación bloqueada, tendrás que identificarte de nuevo. |
| Inactividad | El valor inicial es de 5 minutos sin usar Facturamas. Al actualizar se conserva el intervalo válido de `lock-minutes`. Puedes seleccionar **Desactivado** o 1, 5, 10, 15, 30 o 60 minutos. |
| Reposo y bloqueo de pantalla | Ambos bloquean Facturamas por defecto. Puedes desactivar esta opción. El temporizador de inactividad se configura por separado. Un cambio de usuario de macOS siempre bloquea la aplicación. |
| Método | Elige macOS, un PIN de 6 a 12 dígitos o una contraseña de Facturamas de 10 a 128 caracteres. El mismo método sirve al iniciar y al volver a una sesión bloqueada. |

Con **Bloquear ahora** o **⌃⌘L** puedes bloquear la aplicación en cualquier momento. Al desbloquearla se recuperan las pestañas y los borradores que estaban en memoria. Cerrar la ventana o salir de la aplicación descarta los cambios que no hayas guardado.

Mientras la aplicación está bloqueada, el espacio de trabajo queda oculto y los servicios locales se detienen tras completar las operaciones en curso. Los PDF se abren dentro de la aplicación para que sus ventanas también se cierren al bloquear. En macOS se omite la opción de abrir la aplicación en el navegador.

Después de tres intentos incorrectos de PIN o contraseña se activa una espera de 5 segundos. Con los siguientes errores, el plazo se duplica hasta un máximo de 5 minutos. Puedes recuperar el acceso con macOS incluso durante la espera. Tu PIN o contraseña de Facturamas seguirá vigente hasta que lo cambies en **Seguridad**.

[El proceso principal](mac/security.mjs) guarda los ajustes, el estado del bloqueo y los intentos fallidos en `security.bin`, cifrado mediante `safeStorage` de Electron. En el caso de PIN y contraseña, conserva un valor de comprobación derivado mediante `scrypt` con una sal aleatoria. Las copias JSON de los perfiles excluyen estos datos. Si el archivo es ilegible, la aplicación exige autenticación de macOS. Una vez dentro, revisa y guarda de nuevo los ajustes.

El bloqueo controla el acceso desde la aplicación. Los archivos de datos y las copias ya descargadas mantienen su protección anterior. macOS puede pedir por separado la contraseña del Llavero para autorizar el acceso de Electron a «Safe Storage», especialmente si cambia la firma de la aplicación. Facturamas no recibe la huella ni la contraseña del Mac.

## Perfiles de facturación

Para añadir otro perfil, pulsa el nombre del perfil en la esquina inferior izquierda, o su icono si la barra está plegada. Selecciona **Nuevo perfil**, elige **Sociedad** o **Autónomo** y completa los datos fiscales. Puedes editar la serie de facturas sugerida antes de pulsar **Crear perfil**.

Se abrirá la configuración del nuevo perfil. Si hay cambios sin guardar, se mantienen abiertas las pestañas actuales y puedes cambiar de perfil más tarde desde el mismo menú. Cada perfil tiene su propia numeración, clientes y contactos. Desde la versión 3.9.3, la interfaz y la API local dejan de ofrecer la sincronización de la agenda entre perfiles. La actualización conserva las fichas que ya se habían copiado.

## Logotipo del perfil

Desde la 3.9.4, en **Configuración → Perfil y facturación**, [Pago e Identidad](../GUIA_RAPIDA.md#configurar-el-iban-y-el-logotipo) son bloques independientes. El IBAN se edita en **Pago**. En **Identidad** puedes elegir un archivo del Mac o indicar la URL pública de una imagen.

Al guardar, la API local conserva una copia del logotipo en `~/Library/Application Support/Facturamas/logos/` y la vincula al emisor. Puedes mover el original. Si cambia la imagen publicada en internet, vuelve a indicar la URL y guarda para actualizar la copia. La [copia de seguridad del perfil](#copias-de-seguridad) incluye el logotipo local disponible.

## Eliminar datos del perfil activo

En **Configuración → Gestión de datos**, el panel **Eliminar datos** ocupa todo el ancho bajo **Justificantes de gastos**. Permite abrir [Copias de seguridad](#copias-de-seguridad) antes de borrar una categoría completa. El diálogo identifica al emisor. Para confirmar hay que escribir `ELIMINAR` y pulsar **Eliminar facturas**, **Eliminar clientes** o **Eliminar contactos**, según la operación elegida. **Cancelar** o **Esc** cierran el diálogo sin enviar la solicitud.

El servicio local aplica cada borrado al perfil indicado. El [repositorio de facturas](../backend/internal/repositories/invoice.go) comprueba el estado contable antes de eliminar las facturas y reiniciar los contadores de las series. Si la contabilidad está activa, rechaza la operación. Consulta [qué se conserva en cada caso](../GUIA_RAPIDA.md#eliminar-datos-de-un-perfil).

## Justificantes de gastos

Desde la versión 3.9.2, **Configuración → Gestión de datos → Justificantes de gastos** permite [elegir el destino de cada perfil](../GUIA_RAPIDA.md#elegir-la-carpeta-de-justificantes). El destino inicial es el disco local. El módulo [documents.mjs](mac/documents.mjs) guarda la preferencia en `expense-documents-<id del perfil>.json` dentro del directorio de datos de Electron.

| Destino | Carpeta de la distribución directa |
| --- | --- |
| Local predeterminado | `~/Library/Application Support/Facturamas/Documentos/Gastos/Perfil-<id del perfil>` |
| iCloud Drive predeterminado | `iCloud Drive/Facturamas/Gastos/Perfil-<id del perfil>` |
| Carpeta elegida mediante el selector de macOS | `<carpeta elegida>/Perfil-<id del perfil>` |

En la edición de la Mac App Store la ruta local predeterminada está en el contenedor de la aplicación. Para iCloud Drive y las carpetas personalizadas, macOS concede acceso mediante el selector nativo. Si el permiso caduca, vuelve a elegir la carpeta y guarda la ubicación. La interfaz recibe una referencia temporal a la selección. Los permisos persistentes quedan en el Mac.

Al guardar un adjunto nuevo, la API almacena el archivo original junto al gasto y marca la copia como pendiente. El [proceso de escritura](mac/document-files.mjs) recupera los bytes del registro confirmado. Comprueba la instancia, el perfil, el tipo, la longitud y la huella SHA-256. El nombre sigue el patrón `<nombre simplificado>-<id del gasto>-<12 primeros caracteres de SHA-256>` y termina en `.pdf`, `.png` o `.jpg` según el contenido.

Tras escribir y verificar el archivo, Electron confirma la huella a la API. Si se interrumpe el proceso, **Gastos → Reintentar copia** utiliza el destino actual. Un archivo idéntico con el mismo nombre permite confirmar la copia. Si tiene otro contenido, se conserva y se muestra un aviso. La confirmación indica que el archivo se verificó en el Mac. La sincronización de iCloud Drive depende de macOS.

El cambio de carpeta, la sustitución de un justificante y la eliminación de un gasto dejan intactas las copias externas anteriores. El JSON v5 incluye los originales disponibles en la base de datos. Quedan fuera las preferencias de carpeta, los permisos y el estado de copia pendiente. Al restaurar se recuperan los adjuntos en la aplicación. Las versiones que solo guardaron campos de un gasto no permiten reconstruir su archivo original.

## Copias de seguridad

En **Configuración → Copias de seguridad** puedes descargar un JSON del perfil seleccionado. Incluye sus datos de facturación y numeración, clientes, contactos, facturas, presupuestos, facturas programadas, gastos, movimientos y los adjuntos y logotipo locales disponibles. Para restaurar una copia individual, selecciona el perfil de origen. Si ese perfil ya no existe, se recupera como perfil independiente. Las copias generales antiguas reemplazan todos los perfiles y requieren confirmación.

En macOS, abre esta sección en cada perfil que quieras proteger, activa **Programar copias**, elige una carpeta en iCloud Drive, la frecuencia y la hora local y pulsa **Guardar programación**. La programación empieza desactivada. Se guarda en este Mac y no se importa al restaurar un JSON. En la distribución directa, la carpeta predeterminada es `iCloud Drive/Facturamas`. En la edición de la Mac App Store, usa el selector de carpetas en cada perfil para autorizar el destino. Si caduca el acceso, vuelve a elegirlo y guarda la programación. Cada perfil tiene una subcarpeta `Perfil-<identificador>`, aunque varios perfiles compartan nombre o destino. Con **Hacer copia ahora** puedes probar el destino guardado.

Puedes elegir una frecuencia diaria, semanal o mensual. Si el día elegido no existe en un mes, se usa el último día de ese mes. Al iniciar o desbloquear la aplicación, se comprueban todos los perfiles, aunque tengas abierto otro. Si se han pasado varios plazos, se genera una sola copia actual por perfil pendiente. Si la escritura falla, se vuelve a intentar tras 15 minutos o al desbloquear de nuevo.

Los archivos JSON se guardan sin cifrado adicional y se conservan hasta que los elimines. **Última copia** indica cuándo se guardó el archivo en la carpeta local de iCloud Drive. Puedes consultar la sincronización en Finder.

## Compilación local

Sigue la [guía de instalación para macOS](../README.md#compilar-e-instalar-en-macos). Desde la raíz del repositorio, prepara un Mac con Apple Silicon, macOS 14 o posterior, las herramientas de Xcode, Node.js 24 o posterior con npm y Go 1.26 o posterior.

```bash
npm ci --prefix frontend
npm ci --prefix desktop
npm run package:mac --prefix desktop
```

El resultado por defecto es `desktop/out/Facturamas-darwin-arm64/Facturamas.app`. La versión de `desktop/package.json` se usa para la interfaz empaquetada, el instalador y el paquete de macOS. El identificador de aplicación se conserva como `com.deepcom.facturamas`.

El empaquetador verifica la huella SHA-256 de MongoDB Community Server 8.2.12 para arm64 y extrae el ejecutable y sus avisos. Estos archivos y el enlace al [código fuente de MongoDB](https://github.com/mongodb/mongo/tree/r8.2.12) quedan en `Contents/Resources/app.asar.unpacked/bin/mongodb/`. El programa instalado utiliza ese motor incluso si el usuario carece de una caché local de MongoDB.

| Variable opcional | Uso |
| --- | --- |
| `MAC_MONGODB_TGZ` | Ruta absoluta al archivo oficial `mongodb-macos-arm64-8.2.12.tgz` previamente descargado. Se verifica la misma huella. |
| `MAC_OUT_DIR` | Carpeta de salida. Las rutas relativas parten de `desktop/`. Usa la misma variable al firmar e instalar. |
| `MAC_APP_PATH` | Ruta a una aplicación ya compilada para los scripts de firma, notarización o instalación. |

Para desarrollo, `npm run dev --prefix desktop` inicia Electron y puede descargar el motor de MongoDB. El modo de desarrollo comparte el nombre de la aplicación y puede usar los datos de la cuenta local. Para probar instalaciones vacías emplea una cuenta de prueba independiente.

## Instalar o actualizar

Guarda el trabajo y sal con **⌘Q**. Si ya generaste la aplicación, ejecuta desde la raíz lo siguiente.

```bash
bash desktop/scripts/install-mac.sh
open /Applications/Facturamas.app
```

El script verifica el identificador, la versión y la firma del paquete antes de copiarlo a una carpeta temporal. En una actualización intercambia ambas aplicaciones mediante Swift y deja la anterior en `desktop/out/install.XXXXXXXX/Facturamas.app`. El intercambio requiere que ambas carpetas estén en el mismo volumen. Si el intercambio falla se conserva la instalación anterior.

Para volver a compilar e instalar en un solo paso utiliza `npm run install-app --prefix desktop`. El alias `npm run update-app --prefix desktop` ejecuta el mismo proceso.

## Datos persistentes y actualizaciones

La edición de distribución directa guarda los datos en `~/Library/Application Support/Facturamas/`. Esta carpeta pertenece a la cuenta del usuario y se mantiene al sustituir la aplicación. La edición de la Mac App Store usa su propio contenedor de App Sandbox. Antes de cambiar de canal, exporta y comprueba una copia JSON de cada perfil. Conserva los originales hasta verificar los datos restaurados.

| Ruta | Contenido |
| --- | --- |
| `mongo-data/` | Base de datos local. |
| `pdfs/` y `logos/` | Documentos generados y logotipos. |
| `backup-schedules.json` | Programación local de copias por perfil. |
| `security.bin` | Preferencias de acceso y estado del bloqueo de esta cuenta de macOS. |
| `upgrade-backups/` | Hasta cinco copias previas de la base de datos, los PDF y los logotipos al cambiar de versión. |

## Firma y notarización

Las publicaciones de GitHub a partir de v1.6.2 son de código fuente. El proceso de distribución de una aplicación compilada es independiente de los tags y las notas de versión.

### Preparar el Mac de distribución

1. Instala Xcode completo y prepara la [compilación local](#compilación-local). Comprueba que `/usr/bin/python3 -m pip --version` y `xcrun notarytool --version` funcionan. El generador instala las [dependencias del DMG](scripts/dmg/requirements.txt) en una carpeta temporal y verifica sus huellas.
2. Comprueba con `security find-identity -v -p codesigning` que tienes una identidad **Developer ID Application** válida. Si falta, el titular del equipo puede [emitir el certificado](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) con una solicitud de Acceso a Llaveros. Importa el certificado en el mismo Mac que generó la clave. Conserva una copia protegida de la identidad fuera del repositorio.
3. Configura una vez el perfil del Llavero con el comando siguiente. Sustituye el equipo y el correo. Introduce la [contraseña específica de app](https://support.apple.com/es-es/102654) en el aviso de Terminal. Si ya hay un perfil, puedes seleccionarlo con `APPLE_NOTARY_KEYCHAIN_PROFILE` y, si procede, `APPLE_NOTARY_KEYCHAIN`.

```bash
xcrun notarytool store-credentials Facturamas --team-id TU_EQUIPO --apple-id TU_CORREO
```

Si ya guardaste el perfil `Facturamas-DMG` en el Llavero de inicio de sesión, reutilízalo en la misma Terminal con estas variables.

```bash
export APPLE_NOTARY_KEYCHAIN_PROFILE="Facturamas-DMG"
export APPLE_NOTARY_KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"
```

### Generar y verificar el DMG

Tras `npm run package:mac --prefix desktop`, ejecuta desde la raíz el primer comando y copia la ruta del DMG que imprime al terminar en el segundo comando.

```bash
npm run dmg:mac --prefix desktop
MAC_DMG_PATH="/ruta/absoluta/Facturamas-4.0.0-arm64.dmg" npm run notarize:dmg --prefix desktop
```

El primer comando selecciona la única identidad válida de distribución. Si hay varias, indica la huella exacta en `MAC_CODESIGN_IDENTITY`. Se firma una copia en una carpeta nueva `desktop/out/distribution-…/`. Usa `MAC_OUT_DIR` si la compilación original está en otra carpeta. Mantén juntos el paquete de Electron, `LICENSE` y `LICENSES.chromium.html`.

El segundo comando monta el DMG en modo de solo lectura y comprueba el identificador, la versión y la arquitectura de la aplicación. Verifica las firmas, el equipo, el sello de tiempo y la protección de ejecución de los binarios. Envía a Apple [únicamente el DMG firmado](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution), adjunta el ticket al DMG y valida tanto la imagen como la app montada con Gatekeeper. Si la espera se interrumpe, repite el segundo comando con la misma ruta. El archivo `.submission-id` permite reanudar la solicitud.

Distribuye el **DMG** una vez terminadas las verificaciones. La huella final está en el archivo `.dmg.sha256`. Para instalarlo, abre la imagen, arrastra Facturamas a Aplicaciones y expulsa la imagen antes de abrir la aplicación instalada. Para probar únicamente el diseño, usa `npm run dmg:mac:local --prefix desktop`. El archivo `-local.dmg` tiene firma ad hoc y [Gatekeeper puede bloquearlo en otro Mac](https://support.apple.com/es-es/102445).

### Notarizar la aplicación por separado

Para obtener una aplicación con el ticket directamente en el paquete `.app`, puedes seguir usando el flujo independiente desde la raíz.

```bash
export MAC_CODESIGN_IDENTITY="Developer ID Application: Nombre del desarrollador (TEAMID)"
export APPLE_NOTARY_KEYCHAIN_PROFILE="Facturamas"
npm run package:mac:notarized --prefix desktop
```

El [script de notarización](scripts/notarize-mac.mjs) admite también una clave de App Store Connect (`APPLE_API_KEY`, `APPLE_API_KEY_ID` y `APPLE_API_ISSUER`) o las credenciales `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` y `APPLE_TEAM_ID`. Mantén claves y secretos fuera del repositorio.

## Mac App Store para Apple Silicon

La [variante MAS de Electron](https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide) requiere su propia compilación. Activa App Sandbox, incluye los ejecutables auxiliares en `Contents/Helpers` y omite el aviso de actualizaciones del DMG. Para probarla, cierra primero la edición de distribución directa. Las dos usan el mismo puerto local.

### Empaquetar y firmar para desarrollo

Prepara las dependencias de [compilación local](#compilación-local) e instala Xcode completo. Selecciona tu equipo de Apple Developer en Xcode y genera perfiles de desarrollo de macOS para `com.deepcom.facturamas` y `com.deepcom.facturamas.Intents`. Ambos deben incluir el Mac de pruebas y el certificado **Apple Development**. Con `security find-identity -v -p codesigning` puedes consultar la huella o el nombre exacto de la identidad.

Desde la raíz del repositorio, sustituye los valores de ejemplo y usa un número de compilación entero superior al último enviado a Apple. Mantén las variables en la misma Terminal. Cada empaquetado necesita una carpeta nueva.

```bash
mkdir -p desktop/out
export MAC_OUT_DIR="$(mktemp -d "$PWD/desktop/out/mas.XXXXXXXX")"
export MAS_TEAM_ID="TU_EQUIPO"
export MAS_BUILD_NUMBER=2
export MAS_APP_IDENTITY="HUELLA_DE_APPLE_DEVELOPMENT"
export MAS_APP_PROFILE="/ruta/absoluta/Facturamas.provisionprofile"
export MAS_INTENTS_PROFILE="/ruta/absoluta/FacturamasIntents.provisionprofile"
npm run package:mas --prefix desktop
npm run sign:mas --prefix desktop -- --development
```

Prueba `$MAC_OUT_DIR/Facturamas-mas-arm64/Facturamas.app` en una cuenta de prueba y ciérrala antes de archivar. Si falla la firma, corrige el problema y vuelve a empaquetar en otro `MAC_OUT_DIR`.

### Archivar y exportar

`archive:mas` copia la aplicación firmada, verifica la versión, el equipo y las firmas de los ejecutables, y devuelve una carpeta nueva con `Facturamas.xcarchive`, `export.plist` y `upload.plist`. Este paso es local. Conserva los archivos, perfiles y credenciales fuera de Git.

```bash
MAS_ARCHIVE_DIR="$(npm run --silent archive:mas --prefix desktop)"
echo "$MAS_ARCHIVE_DIR"
```

Comprueba que se ha generado el archivo. Para exportar un paquete local de distribución, ejecuta el siguiente comando. Xcode puede contactar con Apple para gestionar los perfiles y la firma automática. Ambos archivos de opciones conservan el número de compilación indicado.

```bash
xcodebuild -exportArchive -archivePath "$MAS_ARCHIVE_DIR/Facturamas.xcarchive" \
  -exportOptionsPlist "$MAS_ARCHIVE_DIR/export.plist" \
  -exportPath "$MAS_ARCHIVE_DIR/export" -allowProvisioningUpdates
```

Si prefieres firmar el `.pkg` directamente con certificados locales, parte de un empaquetado nuevo, usa perfiles de distribución de App Store Connect y configura `MAS_APP_IDENTITY` con **Apple Distribution** y `MAS_INSTALLER_IDENTITY` con **Mac Installer Distribution**. Ejecuta `npm run sign:mas --prefix desktop` sin `--development`. Este flujo genera el paquete en `MAC_OUT_DIR` y prescinde del archivo de Xcode.

### Envío manual a App Store Connect

Ejecuta este paso **solo cuando quieras subir la compilación** y hayas comprobado la ficha de macOS, el equipo y la versión en App Store Connect. Usa el archivo de desarrollo del paso anterior.

```bash
xcodebuild -exportArchive -archivePath "$MAS_ARCHIVE_DIR/Facturamas.xcarchive" \
  -exportOptionsPlist "$MAS_ARCHIVE_DIR/upload.plist" \
  -exportPath "$MAS_ARCHIVE_DIR/upload" -allowProvisioningUpdates
```

Tras el [envío de la compilación](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/), espera a que Apple termine de procesarla. Revisa los avisos en App Store Connect antes de seleccionar una compilación para revisión y publicación.

## Hacienda y Llavero

La compilación de escritorio genera el auxiliar Swift `bin/facturamas-hacienda` mediante `npm run build:hacienda`. Se empaqueta junto al servicio Go. Los diálogos nativos gestionan la elección de archivos y la contraseña. La consulta pública HTTPS se realiza por separado al pulsar el botón de prueba.

Consulta la [guía del Llavero y las pruebas manuales](LLAVERO_HACIENDA.md) y el [alcance del calendario y de la comprobación de acceso](../HACIENDA.md).

## Arquitectura actual del asistente

El [mapa de dominios y flujo de datos](../ARQUITECTURA_IA.md) distingue la sesión de conversación, las tareas puntuales y las lecturas del perfil. Las secciones siguientes describen la evolución por versión. En el árbol de desarrollo, `native/Assistant.swift` despacha las tareas y `native/AssistantModel.swift` reúne disponibilidad, límites y extracción guiada. El comando de compilación incluye todos los archivos `native/*.swift`. La extensión de Atajos se compila aparte.

## Borradores con Apple Intelligence · 1.8.0

El ejecutable Swift `bin/facturamas-assistant` se compila con `npm run build:assistant` desde desktop. Foundation Models se enlaza de forma débil. El proceso comprueba versión, disponibilidad e idioma en cada solicitud. El puente IPC solo acepta el marco principal desbloqueado del origen local. Una sesión nueva procesa cada texto por entrada estándar, con un límite de 4000 caracteres y 60 segundos. El bloqueo cancela las tareas. Los datos del borrador pasan por un esquema de validación y la API conserva el control de numeración e impuestos.

## Consultas de facturación · 1.9.0

El modelo interpreta cada pregunta sin recibir registros de facturación ni respuestas anteriores. El asistente contrasta los filtros con las palabras de la pregunta. En una continuación explícita, la pestaña combina los filtros validados con los de la última respuesta. El cliente calcula las fechas de calendario y consulta `GET /api/reports/invoices`. Go comprueba el identificador de perfil explícito, suma céntimos por moneda y devuelve una proyección sin líneas ni direcciones. La consulta evita la emisión de programaciones pendientes.

El parámetro opcional `metric` selecciona el importe guardado de cada documento. `total` usa el total final por defecto, `base` la base sin IVA, `vat` el IVA de venta y `withholding` las retenciones. El filtro `min`, los totales y el ranking usan esa misma magnitud. La consulta de cobros usa el estado actual de las facturas y el periodo de emisión. Los saldos contables se consultan en **Cobros y pagos**.

## Digitalizar gastos · 1.10.0

El lector local usa PDFKit para el texto de un PDF y Vision para imágenes y páginas escaneadas. Lee como máximo los primeros y últimos 2000 caracteres si el documento supera los 4000. Foundation Models extrae una propuesta que se contrasta con el texto antes de presentarla. El proceso acepta un documento en base64 por entrada estándar y se cancela al bloquear la sesión. La propuesta pasa al formulario para su revisión. Desde la versión 3.9.2, al guardar el gasto, la API recibe los campos confirmados y el original seleccionado. El texto intermedio del reconocimiento se descarta. La [entrada manual](../GUIA_RAPIDA.md#digitalizar-gastos) admite igualmente un PDF, PNG o JPEG de hasta 6 MiB.

## Conciliación, análisis y programaciones · 1.11.0

Las sugerencias se calculan sobre los movimientos del perfil y las facturas pendientes del informe. Los avisos de importe inusual comparan contra tres veces la mediana de al menos cinco movimientos del mismo signo y moneda. Las comparativas anuales emplean céntimos enteros y omiten el porcentaje cuando la base es cero o negativa. La frecuencia y el calendario se obtienen del texto explícito, separados de la extracción de conceptos. Los borradores de programación bloquean las fechas de inicio pasadas.

### Probar el asistente local

Para comprobar el acceso de extremo a extremo desde `desktop/`, ejecuta `npm run build:desktop` y `npm run test:mac:assistant`. La prueba usa una ventana oculta, una sesión en memoria y respuestas simuladas de la API. Añade `FACTURAMAS_TEST_MODEL=1` al segundo comando para usar el modelo local con un texto ficticio. Puedes especificar la ruta del ejecutable firmado mediante `FACTURAMAS_TEST_ASSISTANT`.

## Siri, Atajos y redacción asistida · 2.0.0

Con Xcode completo, `scripts/build-intents-mac.mjs` compila y valida los metadatos de cuatro acciones de [App Intents](https://developer.apple.com/documentation/appintents/app-extension). Se firma la extensión aislada en `Contents/Extensions/FacturamasIntents.appex`. El empaquetador busca Xcode en `DEVELOPER_DIR` o en `/Applications/Xcode.app`. Con solo las herramientas de línea de comandos se mantienen los enlaces locales. Solo se admiten cuatro URL exactas, sin datos ni parámetros. Se entrega el último destino durante dos minutos tras recibir la petición, cuando la sesión y el perfil estén disponibles. La integración con Apple Intelligence sigue sujeta al estado real del modelo en el equipo.

## Libros locales por perfil

La versión 4.0.0 incluye el [módulo contable](../CONTABILIDAD.md) en la API local. No requiere Apple Intelligence. Haz una copia de cada emisor antes de cambiar de versión. Las versiones anteriores a 2.1 no interpretan el historial contable.

## Chat local desde 2.6.0

El modo predeterminado combina peticiones de borrador e informes de ventas. La tarea nativa de clasificación recibe solo texto y devuelve un destino de una lista cerrada. La interfaz valida la respuesta y la moneda antes de solicitar el borrador. Los modos específicos y Atajos mantienen sus destinos. Usa las pruebas del asistente para comprobar la clasificación y la apertura manual del formulario.

## Conversación local desde 3.2.0

Cada conversación utiliza un proceso Swift con `--session` y una sesión de Foundation Models. Electron limita la concurrencia y conserva hasta cuatro procesos abiertos. El intercambio de mensajes JSON por entrada y salida estándar lleva un identificador de turno y otro de conversación en el puente de Electron. La interfaz reemplaza el texto parcial con la instantánea más reciente. Al cancelar, cerrar o bloquear, Electron termina el proceso correspondiente. La interfaz transmite hasta cuatro intercambios recientes con un máximo conjunto de 4.000 unidades UTF-16. Swift reconstruye el historial con pares completos hasta 2.000 unidades UTF-16.

El modelo sugiere una operación mediante generación guiada. Los módulos de Facturamas validan sus parámetros. Las búsquedas de clientes, los informes y la repetición de facturas usan lecturas con el identificador de perfil explícito. Para repetir, se valida la ficha por NIF y se recalculan los importes antes de abrir un alta. El modelo no selecciona identificadores de documentos ni recibe el historial de facturación. Las sugerencias y previsiones se descartan al cerrar el chat.

La prueba de Electron comprueba la activación, el saludo «hola» sin consultar facturas, la consulta de base sin IVA con seguimiento y una repetición de dos líneas en pestañas independientes. Intercepta las peticiones y falla si detecta escrituras. Para probar con el modelo del sistema en un Mac compatible, ejecuta desde la raíz del proyecto los comandos siguientes.

```bash
npm run build:desktop --prefix desktop
FACTURAMAS_TEST_MODEL=1 FACTURAMAS_TEST_ASSISTANT="$PWD/desktop/bin/facturamas-assistant" npm run test:mac:assistant --prefix desktop
```


### Evaluar el asistente

El [plan y el seguimiento](../PLAN_ASISTENTE.md) describen las pruebas. Comprueba el banco de 100 conversaciones con `node scripts/assistant-eval.mjs --check`. Tras compilar el asistente en un Mac compatible, ejecuta desde la raíz en un entorno de prueba.

```bash
node scripts/assistant-eval.mjs --session "$PWD/desktop/bin/facturamas-assistant" --scope 3.2 --follow
```

El informe mide los destinos sugeridos por Swift y la latencia. Comprueba aparte las cifras, la selección de herramientas y la continuidad en Electron. Usa `--split regular` durante el ajuste y reserva `--split reserved` para la evaluación.

### Consultas financieras desde 3.3.0

El contexto de cada pestaña conserva las fechas resueltas y la fuente de la última consulta válida. Las comparaciones de ventas verifican los totales en céntimos por moneda. El resumen trimestral lee facturas y libros sin llamar a la generación de vencidas. La prueba de Electron cruza del primer trimestre de un año al cuarto del anterior con datos ficticios. El evaluador admite `--scope 3.3` para el grupo de consultas financieras.

### Correcciones conversacionales desde 3.4.0

El modo de sesión recibe el tipo de la propuesta activa. Para una corrección libre, la petición estructurada `amend` recibe solo el último mensaje. El adaptador de la interfaz comprueba que el dato aparezca en el texto y aplica las mismas restricciones de cantidades, moneda y unidad que los cambios directos. El estado anterior para deshacer se mantiene en memoria. Las fechas y la base se calculan localmente.

Prueba los diálogos de documentos con `--scope 3.4 --follow` en el evaluador. La prueba de Electron comprueba la corrección de ocho a seis horas, la base de 390 €, la validez y la restauración de la factura. Los tests de los formularios comprueban los importes, las líneas, la fecha de validez y la selección por NIF.

### Contexto del chat desde 3.4.1

Cada turno transporta como máximo cuatro pares de mensajes y 4000 caracteres de historial. Las respuestas de herramientas se reducen a un estado de la operación. El proceso Swift recibe el tipo de propuesta, los campos pendientes, el estado de selección y el resultado general de la última búsqueda. El renderer contrasta el término propuesto con texto escrito por el usuario o con una referencia anterior de la misma pestaña.

La prueba de Electron con el modelo activado prepara un presupuesto, resuelve una búsqueda entre dos empresas, recupera el contexto y comprueba el importe al introducir el concepto. Usa un perfil ficticio en memoria. Las pruebas de React comprueban además las búsquedas vacías, la interrupción de la lectura y la separación de perfiles.

### Retomar tareas desde 3.5.0

El contexto estructurado admite referencias a borrador, ventas, trimestre, clientes y listados. El puente valida los valores antes de abrir la sesión de Swift. Los botones para retomar una tarea actúan en la pestaña. Al abandonar un modo se cancela su proceso nativo. Al reabrirlo se reconstruye el contexto desde los turnos confirmados. Un cambio de datos invalida los informes de ambos modos.

### Comprobar el asistente de 3.9.0

El panel **Análisis** y el chat utilizan la misma función de lectura y cálculo. El enrutador nativo propone la tarea y comprueba los filtros del mensaje. Electron y la interfaz rechazan los argumentos fuera de rango. El historial de conceptos utiliza `GET /api/reports/history`. Las fichas y los documentos se quedan fuera del canal de generación de sinónimos.

Ejecuta `npm test --prefix frontend -- --run src/assistant/TaskJourneys.test.tsx src/assistant/FinanceInsights.test.tsx` para reproducir los recorridos con respuestas simuladas. El bloque de pruebas nativas del apartado de conversación requiere el modelo local y comprueba aparte la clasificación de las consultas. Las pruebas no miden la precisión general del modelo.
