# Facturamas para macOS

Facturamas es una aplicación de facturación local para autónomos y sociedades. Permite gestionar varios perfiles, emitir facturas y presupuestos, registrar gastos y consultar movimientos bancarios. Los datos se guardan en la cuenta del usuario del Mac.

**Versión 4.0.0 · Apple Silicon (arm64) · macOS 14 o posterior.** Desde la versión 1.7.0 el desarrollo y el empaquetado de escritorio se centran exclusivamente en macOS. El soporte de Windows ha finalizado.

[Guía rápida](GUIA_RAPIDA.md) · [Wiki](https://github.com/javiulacia/facturamas/wiki) · [Versiones en GitHub](https://github.com/javiulacia/facturamas/releases) · [Historial](#historial-de-versiones) · [Documentación de escritorio](desktop/README.md)

## Novedades de la versión 4.0.0

En **Configuración → Hacienda** puedes revisar las obligaciones de cada ejercicio para un autónomo o una sociedad. El calendario evalúa 17 modelos del régimen común de la AEAT. Separa los plazos de presentación y domiciliación de 2026 y 2027, explica las sugerencias y permite registrar una comprobación manual por período. Funciona sin certificado, sin conexión a Internet y con la contabilidad desactivada.

Puedes vincular un certificado del Llavero o importar un archivo `.p12` o `.pfx`. El botón **Probar conexión con la AEAT** comprueba la identidad local y la conexión pública por separado. La identificación se verifica personalmente en la sede electrónica. Las respuestas y anotaciones fiscales se guardan en este Mac, fuera de las copias JSON. [Notas de la versión 4.0.0](https://github.com/javiulacia/facturamas/releases/tag/v4.0.0)

[Guía de Hacienda y pruebas](HACIENDA.md) · [Matriz de modelos](MODELOS_AEAT.md) · [Plazos de 2026 y 2027](PLAZOS_AEAT.md) · [Certificado digital en macOS](desktop/LLAVERO_HACIENDA.md)

### Pago e identidad desde la versión 3.9.4

En **Configuración → Perfil y facturación**, el IBAN se configura en **Pago** y el logotipo en **Identidad**. Puedes elegir un archivo del Mac y revisar la miniatura o pegar la URL pública de la imagen. Al pulsar **Guardar configuración**, Facturamas guarda una copia local para ese perfil.

[Configurar el IBAN y el logotipo](GUIA_RAPIDA.md#configurar-el-iban-y-el-logotipo) · [Notas de la versión 3.9.4](https://github.com/javiulacia/facturamas/releases/tag/v3.9.4)

### Gestión de datos desde la versión 3.9.3

En **Configuración → Gestión de datos**, el panel **Eliminar datos** ocupa todo el ancho bajo **Justificantes de gastos** e incluye un acceso a **Copias de seguridad**. Antes de borrar todas las facturas, los clientes o los contactos de un perfil, revisa el nombre del emisor, escribe `ELIMINAR` y confirma la categoría elegida. Con la contabilidad activa se mantiene la protección frente al borrado de todas las facturas.

Se ha retirado la sincronización de agenda entre perfiles tanto de la aplicación como de la API. Las fichas que se habían copiado a otros perfiles permanecen en sus respectivas agendas.

[Alcance del borrado y pasos de confirmación](GUIA_RAPIDA.md#eliminar-datos-de-un-perfil) · [Notas de la versión 3.9.3](https://github.com/javiulacia/facturamas/releases/tag/v3.9.3)

### Justificantes de gastos desde la versión 3.9.2

En **Configuración → Gestión de datos → Justificantes de gastos**, elige **Disco local** o **iCloud Drive** para cada perfil. Facturamas propone una carpeta y permite cambiarla y abrirla en Finder. El destino inicial es el disco local.

Al guardar un gasto puedes adjuntar un PDF, PNG o JPEG de hasta 6 MiB, con o sin Apple Intelligence. La aplicación conserva el original en la base de datos y escribe una copia en la carpeta elegida. Si falla la escritura, pulsa **Reintentar copia** en **Gastos**. El gasto ya está registrado.

[Elegir la carpeta de justificantes](GUIA_RAPIDA.md#elegir-la-carpeta-de-justificantes) · [Adjuntar y consultar documentos](GUIA_RAPIDA.md#digitalizar-gastos) · [Notas de la versión 3.9.2](https://github.com/javiulacia/facturamas/releases/tag/v3.9.2)

### Seguridad desde la versión 3.9.1

En **Configuración → Seguridad** puedes elegir cómo desbloquear Facturamas. Usa macOS con Touch ID o la contraseña del Mac, crea un PIN o define una contraseña propia de la aplicación. Decide por separado si se pide identificación al abrirla, tras un periodo de inactividad o cuando el Mac entra en reposo o bloquea la pantalla.

Los ajustes se aplican a todos los perfiles de tu cuenta de macOS en este Mac. Puedes recuperar el acceso con macOS si olvidas el PIN o la contraseña de Facturamas. Consulta [cómo configurar el bloqueo](GUIA_RAPIDA.md#configurar-el-bloqueo), [cómo se guardan las preferencias](desktop/README.md#acceso-en-macos) y las [notas de la versión 3.9.1](https://github.com/javiulacia/facturamas/releases/tag/v3.9.1).

### Análisis financiero desde la versión 3.9.0

Consulta ocho informes del perfil en el chat o en el panel Análisis. Puedes cambiar de periodo, retomar el borrador y revisar el origen de las cifras.

Pulsa **Análisis** o pregunta «¿Cuál es mi rentabilidad operativa en 2025?», «¿Cuánto cobraré en los próximos 30 días?» o «Explícame el último asiento». También puedes revisar concentración de clientes, gastos por proveedor, anomalías y posibles duplicados, riesgo de impago y comparativa anual. Al consultar otro año o plazo se releen los datos del perfil. Las cifras se calculan localmente.

[Arquitectura de la IA y memoria local](ARQUITECTURA_IA.md) · [Plan del asistente](PLAN_ASISTENTE.md) · [Guía de contabilidad](CONTABILIDAD.md) · [Plan y alcance](PLAN_CONTABILIDAD.md)

La contabilidad se activa por perfil. Las hojas de caja y módulos son simulaciones. Antes de utilizar los resultados para declarar, revisa los límites de la versión y contrasta los importes con tu asesoría.

## Compilar e instalar en macOS

Las nuevas publicaciones de GitHub contienen el código fuente. Para obtener `Facturamas.app`, compila el proyecto en tu Mac siguiendo estos pasos. La aplicación empaquetada incluye la interfaz, el servicio de facturación y MongoDB. Docker y una instalación separada de MongoDB son opcionales para desarrollar.

### 1. Preparar el Mac

Necesitas un Mac con Apple Silicon, macOS 14 o posterior, las herramientas de línea de comandos de Xcode, Node.js 24 o posterior con npm y Go 1.26 o posterior. La primera compilación descarga dependencias, Electron y el motor de datos.

Para compilar la integración con Apple Intelligence necesitas el SDK de macOS 26 o posterior. Comprueba la versión con `xcrun --show-sdk-version`. En tiempo de ejecución se comprueban macOS 26 o posterior, la disponibilidad del modelo local y el idioma español. Si falta algún requisito, los formularios manuales siguen disponibles desde macOS 14.

Para generar las cuatro acciones de Siri y Atajos, instala Xcode completo en `/Applications/Xcode.app` o configura `DEVELOPER_DIR` con su carpeta `Contents/Developer`. El paquete generado solo con las herramientas de línea de comandos permite abrir las mismas vistas mediante enlaces de Atajos. [Consulta las frases y los enlaces](https://github.com/javiulacia/facturamas/wiki/Asistente-local).

Si aún no tienes las herramientas de Xcode, ejecuta `xcode-select --install` y termina la instalación. Comprueba el entorno desde Terminal.

```bash
uname -m
sw_vers -productVersion
xcode-select -p
git --version
node --version
npm --version
go version
```

El primer comando debe mostrar `arm64`. Puedes obtener [Node.js](https://nodejs.org/es/download) y [Go](https://go.dev/dl/) para macOS desde sus páginas oficiales.

### 2. Obtener las fuentes y las dependencias

```bash
git clone https://github.com/javiulacia/facturamas.git
cd facturamas
npm ci --prefix frontend
npm ci --prefix desktop
```

Si ya tienes el código fuente, abre la carpeta que contiene `backend/`, `frontend/` y `desktop/` y ejecuta los dos comandos `npm ci`. Para reproducir la versión etiquetada, ejecuta `git switch --detach v4.0.0` antes de instalar las dependencias. Los scripts para generar el DMG se incluyen en esta etiqueta.

### 3. Compilar y comprobar la aplicación

Desde la raíz del proyecto, ejecuta estos comandos.

```bash
npm run package:mac --prefix desktop
app="desktop/out/Facturamas-darwin-arm64/Facturamas.app"
codesign --verify --deep --strict --verbose=1 "$app"
open -R "$app"
```

Finder mostrará la aplicación generada. El empaquetador verifica la huella SHA-256 de MongoDB Community Server 8.2.12 antes de incorporar el ejecutable y sus licencias. La aplicación empaquetada puede arrancar sin conexión y sin una descarga inicial de la base de datos.

La compilación local utiliza una firma ad hoc por defecto. Para entregar Facturamas a otro Mac, sigue el [proceso de creación, firma y notarización del DMG](desktop/README.md#firma-y-notarización). El destinatario abre el DMG verificado y arrastra Facturamas a Aplicaciones. Consulta también las [indicaciones de Apple sobre Gatekeeper](https://support.apple.com/es-es/102445).

### 4. Instalar en Aplicaciones

Guarda los borradores y sal de Facturamas con **⌘Q**. Desde la raíz, instala el paquete del paso anterior y ábrelo.

```bash
bash desktop/scripts/install-mac.sh
open /Applications/Facturamas.app
```

El instalador comprueba el identificador, la versión y la firma. Requiere permiso de escritura en `/Applications`. Para sustituir una instalación existente, el repositorio y Aplicaciones deben estar en el mismo volumen. El instalador conserva la versión anterior en una carpeta `desktop/out/install.XXXXXXXX/` e indica la ruta exacta al terminar.

También puedes compilar e instalar en una sola operación con `npm run install-app --prefix desktop` después del paso 2. Este comando vuelve a compilar el proyecto.

### 5. Empezar a trabajar

1. Autoriza el acceso en el diálogo de macOS. Podrás usar Touch ID si está disponible.
2. En un Mac sin datos verás **Crea tu primer perfil**. Elige **Sociedad** o **Autónomo**, completa los datos fiscales y revisa la serie de facturas. Si ya tienes un JSON, elige **Restaurar una copia**.
3. Pulsa **Crear perfil**. El panel de inicio permite añadir el primer cliente, preparar un presupuesto o emitir una factura. Cada perfil empieza con su propia numeración y sin documentos de ejemplo.
4. Si necesitas otro perfil, pulsa el nombre del perfil en la esquina inferior izquierda y selecciona **Nuevo perfil**.

Al actualizar un Mac que ya contiene datos, la aplicación abre el perfil guardado. Un fallo de conexión muestra la opción de reintentar la carga.

## Actualizar una instalación

Exporta una copia de cada perfil en **Configuración → Copias de seguridad**, guarda los borradores y sal con **⌘Q**. Con el repositorio en `main` y los cambios locales guardados, ejecuta desde la raíz lo siguiente.

```bash
git pull --ff-only origin main
npm ci --prefix frontend
npm ci --prefix desktop
npm run update-app --prefix desktop
open /Applications/Facturamas.app
```

Si habías seleccionado una etiqueta con `--detach`, vuelve a la rama con `git switch main` antes de actualizar. El aviso de actualización dentro de la aplicación informa de versiones disponibles. La instalación desde estas fuentes se realiza con los pasos anteriores.

## Funciones principales

| Área | Qué puedes hacer |
| --- | --- |
| Espacio de trabajo | Abrir vistas en pestañas, plegar la barra lateral, guardar favoritos y buscar con **⌘K**. |
| Asistente | Preparar borradores, repetir facturas de varias líneas, recuperar tarifas, prever emisiones y consultar ventas y libros. [Activación, ejemplos y Atajos](https://github.com/javiulacia/facturamas/wiki/Asistente-local). |
| Resumen | Consultar importes facturados, presupuestados y programados, y la previsión anual por moneda. |
| [Perfiles](GUIA_RAPIDA.md#configurar-el-iban-y-el-logotipo) | Configurar datos fiscales, IBAN, logotipo por archivo o URL, serie, moneda, IVA y retención por emisor. |
| Facturas | Crear, duplicar y obtener el PDF. Con contabilidad activa, registra el cobro en Cobros y pagos. La fecha de vencimiento parte de la fecha de emisión. Al filtrar por un cliente, **Descargar todas** reúne sus PDF en un ZIP. |
| Presupuestos | Crear presupuestos con numeración propia y convertirlos en facturas. |
| Programaciones | Buscar por nombre o cliente, consultar el total estimado y la próxima emisión y configurar facturas semanales o mensuales. El servicio comprueba las emisiones pendientes al arrancar y al cargar la lista. |
| [Contabilidad](CONTABILIDAD.md) | Revisar compras, cobros y pagos. Consultar Diario, Mayor, IVA e IRPF. Gestionar activos, periodificaciones y cierres por perfil. |
| Finanzas | Adjuntar, digitalizar y descargar justificantes de gastos, revisar coincidencias de cobros y avisos bancarios y consultar el [calendario fiscal por perfil](HACIENDA.md). |
| Agenda | Buscar, ordenar y editar los clientes y contactos del perfil activo en pestañas independientes. Cada emisor mantiene su propia agenda. |
| [Seguridad](GUIA_RAPIDA.md#configurar-el-bloqueo) | Elegir cómo desbloquear Facturamas, configurar el acceso al iniciar y los bloqueos automáticos o bloquear ahora con **⌃⌘L**. |

## Datos y copias de seguridad

La aplicación almacena los datos fuera de `Facturamas.app`, en `~/Library/Application Support/Facturamas/`. Allí se encuentran la base de datos, los PDF, los logotipos y las preferencias locales. Al detectar un cambio de versión, se conservan hasta cinco copias previas de `mongo-data/`, `pdfs/` y `logos/` en `upgrade-backups/`.

En **Configuración → Copias de seguridad** puedes exportar o restaurar un perfil completo con sus documentos y adjuntos disponibles. El formato v5 conserva el historial contable. La restauración protege los asientos ya registrados y la continuidad de numeración. Las copias generales antiguas pueden sustituir todos los perfiles y requieren confirmación. Los JSON se guardan sin cifrado adicional.

El JSON v5 incluye los originales asociados a los gastos, incluso si su copia en disco está pendiente. La [ubicación de los justificantes](desktop/README.md#justificantes-de-gastos) se configura en cada Mac y queda fuera del JSON. El cambio de carpeta conserva las copias anteriores en su sitio.

Las copias de seguridad programadas en iCloud Drive se activan por separado en cada perfil. Elige la carpeta, la frecuencia y la hora. Si la aplicación estaba cerrada, al siguiente desbloqueo se guarda una copia actual por cada perfil pendiente. Las programaciones locales de copias empiezan desactivadas y cada perfil usa su propia subcarpeta. Consulta [cómo comprobar una copia](desktop/README.md#copias-de-seguridad).

## Desarrollo y pruebas

| Directorio | Responsabilidad |
| --- | --- |
| [desktop/](desktop/README.md) | Electron, acceso de macOS, sesiones, ventanas, iCloud Drive, empaquetado e instalación. |
| [frontend/](frontend/README.md) | React, TypeScript, Vite, pestañas, formularios y servicios de datos. |
| [backend/](backend/README.md) | API Go con Gin, MongoDB, numeración, impuestos, PDF e importación. |
| [tests/](tests/) y [scripts/](scripts/) | Pruebas de escritorio y comprobaciones del proyecto. |

En desarrollo, `npm run dev --prefix desktop` compila y abre Electron. Cierra antes cualquier otra instancia y ten en cuenta que el escritorio usa la carpeta de datos de Facturamas. Usa datos de prueba en una cuenta separada si vas a ensayar cambios de almacenamiento. La interfaz escucha en `127.0.0.1:5174`, la API en `127.0.0.1:3001` y MongoDB en `127.0.0.1:27027`.

Después de compilar el paquete, puedes usar su motor en las pruebas de integración. Estas pruebas trabajan con bases temporales.

```bash
export FACTURAMAS_TEST_MONGOD="$PWD/desktop/out/Facturamas-darwin-arm64/Facturamas.app/Contents/Resources/app.asar.unpacked/bin/mongodb/mongod"
bash scripts/check.sh
npm run test:mac:hacienda --prefix desktop
npm run test:mac:window --prefix desktop
npm run test:mac:assistant --prefix desktop
```

El script comprueba la versión de ambos manifiestos, el formato de Go, los módulos, el análisis estático, las pruebas con detección de carreras, ESLint, Vitest, la compilación web y las pruebas de escritorio. Sin `FACTURAMAS_TEST_MONGOD` se omiten las pruebas que necesitan MongoDB. La prueba de ventana simula la autorización de macOS. La prueba del asistente usa un perfil ficticio y comprueba que un Mac incompatible no permita activarlo. Consulta las [pruebas con el modelo real](desktop/README.md#probar-el-asistente-local).

Para auditar dependencias ejecuta `bash scripts/check.sh --audit` con `govulncheck` en el PATH y conexión a internet. Consulta el [informe de auditoría](AUDITORIA.md) para conocer el alcance de las comprobaciones y las limitaciones.

### Desarrollo web opcional

Para trabajar por separado en la interfaz y la API, puedes ejecutar `./start.sh` desde la raíz con Docker Compose. Usa los puertos locales 5173, 3000 y 27017 y volúmenes propios de Docker. El entorno web está pensado para desarrollo local. La [referencia de la API](backend/README.md) incluye las rutas y la configuración sin Docker.

### Migración de Docker

Si ya tienes un contenedor antiguo sin volumen de logotipos, exporta primero las copias de los perfiles. Antes de recrear el contenedor guarda su directorio de logotipos si existe. Desde el mismo proyecto y con el mismo nombre de Compose puedes transferirlos al volumen nuevo con estos comandos. Conserva la carpeta temporal hasta que hayas verificado los documentos.

```bash
logos="$(mktemp -d)" &&
docker cp facturamas-backend:/root/storage/logos/. "$logos/" &&
docker compose build &&
docker compose stop backend &&
docker compose up --no-start --force-recreate --no-deps backend &&
docker cp "$logos/." facturamas-backend:/root/storage/logos/ &&
docker compose up
```

Si no existe ese directorio en la versión anterior, basta con `docker compose up --build` después de comprobar que dispones de las copias. Mantén los volúmenes de datos de MongoDB y de PDF.

## Historial de versiones

Las etiquetas de [`main` en GitHub](https://github.com/javiulacia/facturamas/tags) señalan revisiones que conservan las fuentes completas. Las doce versiones entre 1.1.0 y 1.6.1 se identificaron a partir de las compilaciones de macOS disponibles. Se documentan como hitos sin etiqueta porque no existe un commit independiente con sus fuentes exactas.

| Versión | Cambio principal | Código |
| --- | --- | --- |
| 4.0.0 | Hacienda por perfil, calendario fiscal de 2026 y 2027, certificados del Llavero y comprobación de la conexión pública con la AEAT. | [v4.0.0](https://github.com/javiulacia/facturamas/tree/v4.0.0) |
| 3.9.4 | Bloques separados de Pago e Identidad. Logotipo por archivo o URL con copia local por perfil. | [v3.9.4](https://github.com/javiulacia/facturamas/tree/v3.9.4) |
| 3.9.3 | Confirmación escrita del borrado por perfil y acceso a copias de seguridad. Se retira la sincronización de agenda entre perfiles. | [v3.9.3](https://github.com/javiulacia/facturamas/tree/v3.9.3) |
| 3.9.2 | Adjunta justificantes PDF, PNG o JPEG a los gastos y elige una carpeta del disco local o de iCloud Drive por perfil. | [v3.9.2](https://github.com/javiulacia/facturamas/tree/v3.9.2) |
| 3.9.1 | Configura el bloqueo al iniciar, por inactividad y al suspender o bloquear el Mac. Elige macOS, PIN o contraseña de Facturamas. | [v3.9.1](https://github.com/javiulacia/facturamas/tree/v3.9.1) |
| 3.9.0 | Consulta ocho informes del perfil en el chat o en el panel Análisis. Puedes cambiar de periodo, retomar el borrador y revisar el origen de las cifras. | [v3.9.0](https://github.com/javiulacia/facturamas/tree/v3.9.0) |
| 3.8.0 | Consulta conceptos ya facturados por fecha y cliente. Apple Intelligence puede proponer sinónimos en el Mac y Facturamas localiza las líneas originales. | [v3.8.0](https://github.com/javiulacia/facturamas/tree/v3.8.0) |
| 3.7.0 | Guarda alias, conceptos, tarifas, plazos y una despedida para los recordatorios. Cada perfil controla sus preferencias en este Mac. | [v3.7.0](https://github.com/javiulacia/facturamas/tree/v3.7.0) |
| 3.6.0 | Busca en once categorías del perfil desde el chat. Las coincidencias aproximadas requieren que confirmes la ficha antes de usarla. | [v3.6.0](https://github.com/javiulacia/facturamas/tree/v3.6.0) |
| 3.5.0 | Mantén un borrador, una búsqueda y consultas abiertas en la misma conversación. Puedes volver a una tarea y deshacer hasta diez cambios del borrador. | [v3.5.0](https://github.com/javiulacia/facturamas/tree/v3.5.0) |
| 3.4.2 | El asistente distingue el saldo pendiente del total, conserva los borradores heredados fuera de las ventas y permite reutilizar conceptos con su factura de origen. | [v3.4.2](https://github.com/javiulacia/facturamas/tree/v3.4.2) |
| 3.4.1 | Las búsquedas de clientes conservan el documento en curso. Puedes precisar un nombre, elegir una ficha y seguir preparando el presupuesto sin repetir el importe. | [v3.4.1](https://github.com/javiulacia/facturamas/tree/v3.4.1) |
| 3.4.0 | Prepara facturas y presupuestos en varios mensajes, revisa los cambios y deshaz la última corrección antes de abrir el formulario. | [v3.4.0](https://github.com/javiulacia/facturamas/tree/v3.4.0) |
| 3.3.0 | El chat permite explorar el resumen de un trimestre, consultar el IVA de los libros y comparar los resultados con otro periodo. | [v3.3.0](https://github.com/javiulacia/facturamas/tree/v3.3.0) |
| 3.2.0 | El chat usa una sesión del modelo local por conversación y responde progresivamente a saludos, dudas y peticiones de ayuda. | [v3.2.0](https://github.com/javiulacia/facturamas/tree/v3.2.0) |
| 3.1.0 | El asistente responde a saludos, explica cómo usar Facturamas y permite completar o corregir una factura o un presupuesto en varios mensajes. | [v3.1.0](https://github.com/javiulacia/facturamas/tree/v3.1.0) |
| 3.0.0 | El chat permite elegir una factura anterior, revisar sus líneas, añadir horas y abrir un borrador nuevo. También prepara una previsión mensual de emisiones recurrentes. | [v3.0.0](https://github.com/javiulacia/facturamas/tree/v3.0.0) |
| 2.9.0 | El chat consulta el IVA trimestral, el resultado contable, los gastos sin contabilizar y los movimientos sin conciliar. | [v2.9.0](https://github.com/javiulacia/facturamas/tree/v2.9.0) |
| 2.8.0 | El chat permite completar borradores de facturas y presupuestos a partir del historial del cliente, previa petición. | [v2.8.0](https://github.com/javiulacia/facturamas/tree/v2.8.0) |
| 2.7.0 | El asistente busca clientes y facturas por número, lista presupuestos abiertos y muestra próximas programaciones. | [v2.7.0](https://github.com/javiulacia/facturamas/tree/v2.7.0) |
| 2.6.0 | El chat distingue consultas, facturas, presupuestos y programaciones. Mantiene los modos manuales y los accesos de Atajos. | [v2.6.0](https://github.com/javiulacia/facturamas/tree/v2.6.0) |
| 2.5.0 | El asistente interpreta precios cerrados, horas fraccionarias y preguntas de seguimiento por cliente y periodo. | [v2.5.0](https://github.com/javiulacia/facturamas/tree/v2.5.0) |
| 2.4.0 | Resumen trimestral, configuración contable integrada y cierre de varias pestañas. | [v2.4.0](https://github.com/javiulacia/facturamas/tree/v2.4.0) |
| 2.3.0 | Compras con tratamientos específicos, anticipos de clientes y conciliación posterior con el banco. Nuevas hojas de trabajo para el criterio de caja y la estimación objetiva. | [v2.3.0](https://github.com/javiulacia/facturamas/tree/v2.3.0) |
| 2.2.0 | La contabilidad incorpora inmovilizado, amortización, existencias, periodificaciones, informes comparativos y una operación conjunta de regularización, cierre y apertura. | [v2.2.0](https://github.com/javiulacia/facturamas/tree/v2.2.0) |
| 2.1.0 | Diario, Mayor, sumas y saldos, facturas recibidas, proveedores y conciliación por perfil. Las copias v5 conservan el historial y los vínculos con facturas, gastos y banco. | [v2.1.0](https://github.com/javiulacia/facturamas/tree/v2.1.0) |
| 2.0.0 | Cuatro acciones de Siri y Atajos abren el asistente de Facturamas. Puedes mejorar las descripciones de facturas y presupuestos y redactar recordatorios para facturas pendientes. La aplicación no envía mensajes. | [v2.0.0](https://github.com/javiulacia/facturamas/tree/v2.0.0) |
| 1.11.0 | Banco sugiere coincidencias con facturas pendientes y señala posibles duplicados. El asistente compara dos ejercicios y prepara programaciones semanales o mensuales en pausa. | [v1.11.0](https://github.com/javiulacia/facturamas/tree/v1.11.0) |
| 1.10.0 | Gastos permite leer facturas y tickets en el Mac, revisar una propuesta y buscar por número de factura o categoría. | [v1.10.0](https://github.com/javiulacia/facturamas/tree/v1.10.0) |
| 1.9.0 | Pregunta por importes, clientes y cobros en el asistente. Los informes separan las monedas y permiten abrir las facturas o descargar un ZIP de un solo cliente. | [v1.9.0](https://github.com/javiulacia/facturamas/tree/v1.9.0) |
| 1.8.0 | El asistente local prepara borradores de facturas y presupuestos en una pestaña independiente. La activación es opcional por perfil y depende de la disponibilidad del modelo en el Mac. | [v1.8.0](https://github.com/javiulacia/facturamas/tree/v1.8.0) |
| 1.7.1 | Listados a todo el ancho y formularios en pestañas independientes para Programaciones, Clientes y Contactos. | [v1.7.1](https://github.com/javiulacia/facturamas/tree/v1.7.1) |
| 1.7.0 | Desarrollo exclusivo para macOS, retirada del instalador de Windows y actualización de las instrucciones de compilación. | [v1.7.0](https://github.com/javiulacia/facturamas/tree/v1.7.0) |
| 1.6.2 | Primer inicio vacío, creación o restauración del primer perfil y motor local incluido en el paquete. | [v1.6.2](https://github.com/javiulacia/facturamas/tree/v1.6.2) |
| 1.6.1 | Auditoría, sesión local, reservas de numeración y protección de la instalación anterior. | Sin etiqueta |
| 1.6.0 | Configuración reorganizada y copias de seguridad por perfil en iCloud Drive. | Sin etiqueta |
| 1.5.0 | Alta de sociedades y autónomos desde el menú lateral. | Sin etiqueta |
| 1.4.2 | Corrección de los clics bloqueados al abrir el espacio de trabajo. | Sin etiqueta |
| 1.4.1 | Cambio del color de acento de la interfaz a azul. | Sin etiqueta |
| 1.4.0 | Desbloqueo con Touch ID y bloqueo por inactividad en macOS. | Sin etiqueta |
| 1.3.3 | Más espacio para la descripción en el PDF al compactar horas y precio. | Sin etiqueta |
| 1.3.2 | Salto de línea para descripciones largas en las facturas PDF. | Sin etiqueta |
| 1.3.1 | Emisión y vencimiento con la misma fecha local por defecto. | Sin etiqueta |
| 1.3.0 | Descarga en ZIP de los PDF filtrados por cliente. | Sin etiqueta |
| 1.2.0 | Pestañas y barra lateral plegable. | Sin etiqueta |
| 1.1.0 | Gastos, movimientos bancarios y calendario fiscal. | Sin etiqueta |
| 1.0.2 | Instalador y firma opcional para la edición histórica de Windows. | [v1.0.2](https://github.com/javiulacia/facturamas/tree/v1.0.2) |
| 1.0.1 | Flujo de notarización de macOS y ajustes del servicio de escritorio. | [v1.0.1](https://github.com/javiulacia/facturamas/tree/v1.0.1) |
| 1.0.0 | Primera versión etiquetada, avisos de actualización y empaquetado para Mac. | [v1.0.0](https://github.com/javiulacia/facturamas/tree/v1.0.0) |

Consulta los [cambios contables de v2.0.0 a v2.3.0](https://github.com/javiulacia/facturamas/compare/v2.0.0...v2.3.0) o la [transición a macOS de v1.6.2 a v1.7.0](https://github.com/javiulacia/facturamas/compare/v1.6.2...v1.7.0).

## Licencia y contacto

El código de Facturamas se distribuye bajo [licencia MIT](LICENSE). Los componentes de terceros conservan sus licencias. La distribución local incluye los avisos de [MongoDB Community Server](https://github.com/mongodb/mongo/tree/r8.2.12).

[Facturamas](https://facturamas.es/) · [DEEPCOM NET, S.L.U.](https://deepcom.net) · [Contacto](mailto:javi@deepcom.net)
