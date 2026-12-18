# Facturamas Desktop

Wrapper Electron para ejecutar `facturamas` como app de escritorio sin Docker.

## Cómo funciona

- Construye un frontend específico en `desktop/frontend-dist`
- Lanza un MongoDB embebido local
- Arranca el backend Go en local en `http://127.0.0.1:3001`
- Sirve el frontend desktop en `http://127.0.0.1:5174`
- Abre una ventana de Electron sobre esa versión

## Primer inicio en macOS

El paquete para Apple Silicon requiere macOS 14 o posterior. Al descomprimir el ZIP, arrastra `Facturamas.app` a Aplicaciones. La aplicación incluye el servidor local de datos y puede crear el primer perfil sin conexión a internet.

Al desbloquear una instalación vacía aparece **Crea tu primer perfil**. Elige **Sociedad** o **Autónomo**, indica los datos de quien factura y revisa la serie sugerida. Pulsa **Crear perfil** para empezar a trabajar en el panel de inicio. El primer perfil queda activo y se utiliza por defecto. Los clientes, documentos y programaciones empiezan vacíos.

Si ya tienes una copia JSON, puedes elegir **Restaurar una copia** antes de crear un perfil. Tendrás que seleccionar el archivo y confirmar la operación. Las copias automáticas en iCloud Drive empiezan desactivadas.

Una actualización mantiene los perfiles existentes. Si falla la lectura de la lista de perfiles, la interfaz permite reintentar la conexión. El formulario inicial aparece únicamente cuando el servidor confirma que la lista está vacía.

## Acceso en macOS

Al abrir Facturamas, macOS solicita autorización antes de iniciar la base de datos y la API locales. Si Touch ID está disponible, utiliza la huella. Las alternativas de autenticación las ofrece macOS en su propio diálogo. Si cancelas, la ventana permanece bloqueada y puedes volver a intentarlo.

El bloqueo se activa al suspender el Mac, bloquear la sesión o pasar cinco minutos sin interactuar con Facturamas. En **Facturamas → Bloquear tras inactividad** puedes elegir 1, 5, 15 o 30 minutos. Con **⌃⌘L** puedes bloquear la aplicación de inmediato. Al desbloquearla se recuperan las pestañas y los borradores que estaban en memoria. Cerrar la ventana o salir de la aplicación descarta los cambios que no hayas guardado.

Mientras la aplicación está bloqueada, el espacio de trabajo queda oculto y los servicios locales se detienen tras completar las operaciones en curso. Los PDF se abren dentro de la aplicación para que sus ventanas también se cierren al bloquear. En macOS se omite la opción de abrir la aplicación en el navegador.

El bloqueo controla el acceso desde la aplicación. Los archivos de datos y las copias ya descargadas mantienen su protección anterior. macOS puede pedir por separado la contraseña del Llavero para autorizar el acceso de Electron a «Safe Storage», especialmente si cambia la firma de la aplicación. Facturamas no recibe la huella ni la contraseña.

## Perfiles de facturación

Para añadir otro perfil, pulsa el nombre del perfil en la esquina inferior izquierda, o su icono si la barra está plegada. Selecciona **Nuevo perfil**, elige **Sociedad** o **Autónomo** y completa los datos fiscales. Puedes editar la serie de facturas sugerida antes de pulsar **Crear perfil**.

Se abrirá la configuración del nuevo perfil. Si hay cambios sin guardar, se mantienen abiertas las pestañas actuales y puedes cambiar de perfil más tarde desde el mismo menú. Cada perfil tiene su propia numeración y sus propios clientes. La sincronización manual de la agenda añade clientes y contactos que faltan en cada perfil. Conserva los datos de las fichas existentes.

## Copias de seguridad

En **Configuración → Copias de seguridad** puedes descargar un JSON del perfil seleccionado. Incluye sus datos de facturación y numeración, clientes, contactos, facturas, presupuestos, facturas programadas, gastos, movimientos y los adjuntos y logotipo locales disponibles. Para restaurar una copia individual, selecciona el perfil de origen. Si ese perfil ya no existe, se recupera como perfil independiente. Las copias generales antiguas reemplazan todos los perfiles y requieren confirmación.

En macOS, abre esta sección en cada perfil que quieras proteger, activa **Programar copias**, elige una carpeta en iCloud Drive, la frecuencia y la hora local y pulsa **Guardar programación**. La programación empieza desactivada. Se guarda en este Mac y no se importa al restaurar un JSON. La carpeta predeterminada es `iCloud Drive/Facturamas`. Cada perfil tiene una subcarpeta `Perfil-<identificador>`, aunque varios perfiles compartan nombre o destino. Con **Hacer copia ahora** puedes probar el destino guardado.

Puedes elegir una frecuencia diaria, semanal o mensual. Si el día elegido no existe en un mes, se usa el último día de ese mes. Al iniciar o desbloquear la aplicación, se comprueban todos los perfiles, aunque tengas abierto otro. Si se han pasado varios plazos, se genera una sola copia actual por perfil pendiente. Si la escritura falla, se vuelve a intentar tras 15 minutos o al desbloquear de nuevo.

Los archivos JSON se guardan sin cifrado adicional y se conservan hasta que los elimines. **Última copia** indica cuándo se guardó el archivo en la carpeta local de iCloud Drive. Puedes consultar la sincronización en Finder.

## Requisitos de compilación

- macOS para generar `.app`
- Windows se puede empaquetar desde macOS con el script correspondiente
- Node.js 24+
- Go 1.26+

Instala las dependencias de la interfaz con `npm ci --prefix frontend` desde la raíz antes de compilar el escritorio.

## Uso

```bash
cd desktop
npm ci
npm run dev
```

## Generar `.app` local

```bash
cd desktop
npm ci
npm run package:mac
```

La app se generará en:

```bash
desktop/out/Facturamas-darwin-arm64/Facturamas.app
```

El empaquetador solo incluye los recursos necesarios para ejecutar Facturamas. Obtiene MongoDB Community Server 8.2.12 para macOS arm64 desde el servidor oficial y verifica el SHA-256 antes de extraerlo. Puedes indicar el archivo oficial con `MAC_MONGODB_TGZ` y cambiar la carpeta de salida con `MAC_OUT_DIR`. El paquete contiene el servidor, sus licencias y el enlace al [código fuente de MongoDB](https://github.com/mongodb/mongo/tree/r8.2.12) en `Contents/Resources/app.asar.unpacked/bin/mongodb/`.

Si `MAC_CODESIGN_IDENTITY` no está definido, el paquete macOS se firma localmente. [Gatekeeper puede bloquear su apertura en otro Mac](https://support.apple.com/es-es/102445).

## Generar `.app` notarizada para distribucion publica

Para evitar avisos de Gatekeeper en usuarios finales, necesitas instalar en el llavero de macOS un certificado:

```text
Developer ID Application: Nombre del desarrollador (TEAMID)
```

Despues genera el paquete indicando la identidad exacta:

```bash
cd desktop
export MAC_CODESIGN_IDENTITY="Developer ID Application: Nombre del desarrollador (TEAMID)"
npm run package:mac
```

Para notarizar con Apple, usa una de estas opciones:

```bash
# Opcion A: perfil guardado previamente en Keychain con xcrun notarytool store-credentials
export APPLE_NOTARY_KEYCHAIN_PROFILE="facturamas-notary"

# Opcion B: Apple ID y contrasena especifica de app
export APPLE_ID="tu-apple-id"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="TEAMID"

# Opcion C: App Store Connect API key
export APPLE_API_KEY="/ruta/segura/AuthKey_KEYID.p8"
export APPLE_API_KEY_ID="KEYID"
export APPLE_API_ISSUER="issuer-uuid"
```

Y ejecuta:

```bash
npm run package:mac:notarized
```

No guardes nunca contrasenas, claves `.p8` ni secretos de notarizacion en el repositorio.

## Generar paquete Windows

```bash
cd desktop
npm ci
npm run package:win
```

El comando genera un instalador NSIS en:

```text
desktop/out/Facturamas-Setup-VERSION-x64.exe
```

La instalacion es por usuario y mantiene los datos en `%APPDATA%\Facturamas`, por lo que instalar una version nueva no borra facturas, presupuestos, clientes, PDFs ni configuracion.

Si no hay certificado configurado, el paquete Windows se genera sin firma Authenticode. Windows puede mostrar avisos de SmartScreen o de seguridad indicando que no se puede comprobar el editor.

Para distribuir a terceros con menos avisos, necesitas un certificado de firma de codigo para Windows. Con un `.pfx`:

```bash
cd desktop
export WINDOWS_CERTIFICATE_FILE="/ruta/segura/certificado.pfx"
export WINDOWS_CERTIFICATE_PASSWORD="contrasena-del-certificado"
npm run package:win
```

Tambien puedes usar un proveedor HSM/KeyLocker o parametros personalizados de `signtool`:

```bash
export WINDOWS_SIGN_WITH_PARAMS='sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 ...'
npm run package:win
```

No guardes nunca certificados `.pfx`, contrasenas ni claves de firma en el repositorio.

## Datos persistentes y actualizaciones

Los datos de usuario no se guardan dentro de la carpeta de instalación ni dentro del `.app`/paquete Windows. La app usa el directorio estable de datos de Electron para `Facturamas`:

- macOS: `~/Library/Application Support/Facturamas`
- Windows: `%APPDATA%\Facturamas`

Dentro de esa carpeta se guardan:

- `mongo-data/`: base de datos local.
- `pdfs/`: PDFs generados.
- `logos/`: logos subidos en configuración.

Al instalar una versión nueva, el usuario puede reemplazar la aplicación sin borrar esos datos. Además, cuando Facturamas detecta un cambio de versión al arrancar, crea una copia previa en:

```text
upgrade-backups/
```

Se conservan automáticamente las 5 copias de actualización más recientes.

## Instalar o actualizar en `Applications`

Guarda el trabajo y cierra Facturamas. El instalador comprueba el identificador, la versión y la firma de la nueva aplicación. En una actualización intercambia las copias con Swift y conserva la anterior dentro de `desktop/out/install.XXXXXXXX/`. Necesitas las herramientas de línea de comandos de Xcode y ambas carpetas en el mismo volumen. Si el intercambio falla se mantiene la aplicación instalada.

```bash
cd desktop
npm run install-app
```

o, si prefieres el alias:

```bash
cd desktop
npm run update-app
```

## Nota

Esta estructura no afecta a la versión web actual.

- La versión web sigue funcionando como hasta ahora
- La versión desktop usa sus propios puertos y su propio almacenamiento local
- Los backups desde configuración incluyen perfiles, configuración, facturas, presupuestos, clientes y contactos
- La app permite resetear por separado facturas, clientes y contactos
- La carpeta `desktop/assets/` contiene los iconos usados al empaquetar la app
