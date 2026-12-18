# Auditoría de Facturamas

18 de diciembre de 2026 · macOS Apple Silicon

## Seguimiento de la versión 1.7.1

Se revisaron las altas y ediciones de Programaciones, Clientes y Contactos en pestañas independientes. Las pruebas cubrieron la conservación del filtro, la confirmación al descartar cambios y el bloqueo de la edición cuando falla la carga de la ficha. En la aplicación compilada se comprobó con dos perfiles ficticios que las nuevas fichas se guardaban en el perfil seleccionado.

Pasaron las pruebas Go con detección de carreras y MongoDB temporal, 46 pruebas de interfaz, 26 de escritorio y dos de ventana. Las auditorías de npm de ambos proyectos y `govulncheck` terminaron sin avisos. Se verificó la firma local del paquete para Apple Silicon.

En un entorno temporal de Electron, con puertos propios y autorización simulada, se probaron el primer inicio, la emisión de una factura, la generación de PDF y la restauración de una copia. Al actualizar desde 1.7.0 se conservaron el perfil activo y los identificadores del cliente, el contacto, la programación y la factura de prueba. También se comprobó la creación de la copia previa a la actualización.

## Seguimiento de la versión 1.7.0

Se retiraron el instalador de Windows y sus dependencias directas. En un clon limpio de la versión 1.7.0, las auditorías completas de npm de escritorio e interfaz y `govulncheck` terminaron sin avisos. El comando `bash scripts/check.sh --audit` incluye ahora las dependencias de desarrollo de escritorio. Los resultados son los obtenidos en la fecha de la revisión.

Se verificaron la compilación local para macOS, la firma ad hoc, las pruebas Go con MongoDB 8.2.12 temporal, 35 pruebas de interfaz, 26 de escritorio y dos de ventana. Con autorización simulada y carpetas temporales se comprobaron el primer inicio, la emisión de una factura, la generación de PDF, la restauración y la actualización desde 1.6.2. El ensayo mantuvo separados los datos de usuario y los puertos de la aplicación instalada.

La distribución pública de la aplicación compilada, el uso de Touch ID físico y la sincronización entre dos equipos quedan fuera de estas pruebas. Las nuevas publicaciones en GitHub incluyen únicamente las fuentes del proyecto.

## Revisión original de la versión 1.6.1

## Resultado

La versión instalada se ha validado para el uso local de una persona en un Mac de confianza. Los perfiles permiten llevar contabilidades separadas dentro de la misma sesión. No son cuentas independientes con permisos propios. Antes de una distribución pública o un servicio compartido hay trabajo pendiente en autenticación, firma y empaquetado.

La revisión abarcó el código Go, las operaciones con MongoDB, React, Electron, las copias de seguridad y la configuración de Docker. Se emplearon perfiles ficticios, bases de datos temporales y una carpeta de prueba en lugar del iCloud del usuario. No se revisó la contabilidad real ni el cumplimiento tributario.

## Correcciones aplicadas

| Prioridad | Problema observado | Cambio y verificación |
| --- | --- | --- |
| Alta | Dos emisiones simultáneas podían elegir el mismo número. Las copias antiguas podían carecer de contador y secuencia. | Reserva atómica por perfil y serie. Se comprueba también el número impreso. Pruebas con 20 emisiones concurrentes y restauración sin contador. |
| Alta | Un reintento tras guardar la factura y antes de actualizar la programación o el presupuesto podía duplicarla. | Identidad estable por operación, comprobación del contenido del presupuesto y avance por cada ocurrencia. Pruebas de interrupción, reintento y cambio de importe. |
| Alta | Marcar una factura como pagada podía sobrescribir el documento original. Una actualización concurrente podía dejar un PDF antiguo. | Actualización exclusiva del estado, control de revisión y sincronización de lectura, edición y publicación del PDF. Las facturas archivadas conservan su adjunto al cambiar el estado. |
| Alta | La sincronización de agenda borraba entradas antes de volver a insertarlas. | Se añaden las fichas que faltan conservando los identificadores y los cambios de cada perfil. Se probó repetir la operación. |
| Alta | La API de la aplicación Mac aceptaba peticiones locales sin comprobar la sesión. | Credencial aleatoria por desbloqueo, distinta del identificador público de salud. La añaden Electron y el programador de copias. Se verificaron el rechazo sin sesión y el acceso autorizado a datos, PDF y copias. |
| Alta | Un logotipo remoto podía provocar conexiones internas o una lectura sin límite. | Comprobación del destino al conectar, redirecciones restringidas, puertos 80 y 443, límite de 5 MiB y comprobación de formato y dimensiones. Se admiten PNG, JPEG y GIF de hasta 16 megapíxeles y 8192 píxeles por lado. |
| Alta | La interfaz podía sustituir un porcentaje del 0 % por otro valor o combinar importes en distintas divisas. | Se conserva el cero, se redondea por línea y se separan las divisas. Pruebas con autónomo y sociedad. |
| Media | Una respuesta anterior podía rellenar otra vista o permitir editar un documento que no se había cargado. | Se cancelan lecturas obsoletas, se muestran errores recuperables y se aíslan las pestañas. Se cargan las vistas secundarias al abrirlas. |
| Media | Una preferencia dañada o un fallo de disco durante una copia afectaban a las demás. | Se aíslan los errores de configuración, se comprueba el destino antes de publicar y se reintenta guardar el estado sin rehacer una copia ya terminada durante la misma sesión. |
| Media | La instalación eliminaba el paquete anterior antes de copiar la actualización. | Se verifica el paquete, se comprueba que la app está cerrada y se intercambian ambas versiones. Se mantiene la anterior. |
| Media | Los comandos normales de lint y pruebas fallaban. El entorno Docker usaba versiones antiguas y los logotipos no persistían. | Se configuraron ESLint, Vitest y jsdom, se actualizaron las dependencias y se añadió un control reproducible. Compose limita los puertos publicados a localhost y conserva los logotipos en un volumen propio. |

## Dependencias

Resultados de los análisis realizados sobre los archivos de bloqueo y el código de esta versión. Los recuentos de npm incluyen paquetes afectados indirectamente.

| Comprobación | Antes | Después |
| --- | --- | --- |
| Go, llamadas detectadas por govulncheck | 13 avisos en 4 módulos | 0 |
| Interfaz, npm audit completo | 23 avisos | 0 |
| Escritorio, npm audit completo | 25 avisos | 13 de desarrollo |
| Escritorio, npm audit --omit=dev | Sin medición inicial separada | 0 |

En la versión 1.6.1, los 13 avisos restantes correspondían a las herramientas de empaquetado de Windows. Uno era de gravedad alta en `tar` y doce eran moderados. Los paquetes afectados quedaban fuera del ASAR instalado. En 1.7.0 se retiró `electron-builder`.

El análisis de Go se ejecutó con Go 1.27.5. El mínimo del módulo ahora es Go 1.26. El cliente MongoDB sigue en la rama 1.x actualizada a 1.17.7. Su paso a 2.x requiere migrar las interfaces y volver a probar las restauraciones. El entorno de JavaScript utilizó Node 24.24.0 y Electron 42.11.18.

## Validación reproducible

Desde la raíz, instala las dependencias con `npm ci --prefix frontend` y `npm ci --prefix desktop`. Para ejecutar también las pruebas con MongoDB, define `FACTURAMAS_TEST_MONGOD` con la ruta del ejecutable local. El código de prueba crea bases de datos temporales.

```bash
bash scripts/check.sh --audit
npm run test:mac:window --prefix desktop
npm audit --prefix desktop
```

El primer control requiere `govulncheck` en el PATH y acceso a los avisos de seguridad. Ejecuta las pruebas Go con detección de carreras, verifica los módulos, comprueba el formato, ejecuta `go vet`, lint, las pruebas de React y escritorio, la compilación web y la validación de Compose cuando está instalado. El último comando muestra también los avisos de desarrollo descritos arriba y puede terminar con código distinto de cero.

En esta revisión pasaron 27 pruebas de interfaz, 26 de escritorio, las pruebas Go con MongoDB 8.2.6 aislado y las dos comprobaciones de ventana. También se realizaron recorridos de integración en Electron con autenticación simulada, una desconexión del destino y varios reinicios. Se verificó el acceso directo a copias, la restauración de un solo perfil y la conservación del segundo. Se comprobó el paquete firmado, la entrega de los 17 recursos de interfaz desde el ASAR y la igualdad del backend y el ASAR entre el paquete y la instalación.

## Pendientes antes de ampliar el uso

1. **Distribución pública.** La firma es local. Antes de distribuir el paquete compilado por Internet, validar con Developer ID, notarización y una instalación limpia en otro Mac.
2. **Acceso compartido.** La protección de sesión de Electron se aplica a macOS. El servicio web y la base de datos local carecen de autenticación multiusuario. Evitar exponer los puertos a Internet o a equipos no confiables. Antes de compartir datos se necesita autenticación, autorización por perfil y protección del acceso a la base de datos.
3. **Continuidad de la numeración.** Una interrupción entre reservar el número y guardar la factura todavía puede dejar un hueco. Los bloqueos de conversión y generación están en un único proceso. Para varias instancias hay que coordinar las escrituras y definir una política de recuperación de reservas.
4. **Recuperación ante interrupciones.** La restauración prepara las colecciones y revierte los errores detectados. MongoDB local no ofrece aquí una transacción global frente a una pérdida de corriente. Conservar copias independientes y probar la recuperación con el volumen real antes de migrar datos. La API admite 4 MiB por petición ordinaria y 512 MiB por importación. Las copias JSON no llevan cifrado adicional. Si el disco impide guardar el estado y se cierra la aplicación, al reabrir puede repetirse una copia.
5. **Verificación adicional.** Faltan una prueba real de subida y recuperación desde otro dispositivo iCloud, Touch ID físico con la nueva firma y la ejecución completa de los contenedores. En Docker se conserva el usuario raíz del backend para leer los antiguos PDF privados, con capacidades retiradas y sistema de archivos de solo lectura fuera de los volúmenes y temporales. Antes de recrear contenedores antiguos, seguir la [migración de logotipos](README.md#migración-de-docker).

Las restricciones de navegación y el aislamiento de Electron se revisaron con la [guía de seguridad de Electron](https://www.electronjs.org/docs/latest/tutorial/security) y su [API de solicitudes de red](https://www.electronjs.org/docs/latest/api/web-request). La validación de destinos de logotipos sigue las recomendaciones de [OWASP para solicitudes del servidor a recursos externos](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
