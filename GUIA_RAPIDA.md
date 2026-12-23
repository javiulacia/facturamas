# Guía rápida de Facturamas para macOS

**Para un Mac con Apple Silicon y macOS 14 o posterior.** Las nuevas [publicaciones de GitHub](https://github.com/javiulacia/facturamas/releases) ofrecen código fuente. Si ya tienes `Facturamas.app` compilada, arrástrala a Aplicaciones y pasa al [primer inicio](#primer-inicio).

## Compilar e instalar

Necesitas Git, las herramientas de línea de comandos de Xcode, Node.js 24 o posterior con npm y Go 1.26 o posterior. Si te faltan las herramientas de Xcode, ejecuta `xcode-select --install`. La primera compilación requiere conexión a internet.

Para compilar la integración con Apple Intelligence necesitas el SDK de macOS 26 o posterior. Comprueba la versión con `xcrun --show-sdk-version`. En tiempo de ejecución se comprueban macOS 26 o posterior, la disponibilidad del modelo local y el idioma español. Si falta algún requisito, los formularios manuales siguen disponibles desde macOS 14.

Para generar las cuatro acciones de Siri y Atajos, instala Xcode completo en `/Applications/Xcode.app` o configura `DEVELOPER_DIR` con su carpeta `Contents/Developer`. El paquete generado solo con las herramientas de línea de comandos permite abrir las mismas vistas mediante enlaces de Atajos. [Consulta las frases y los enlaces](https://github.com/javiulacia/facturamas/wiki/Asistente-local).

Guarda tus cambios y sal de Facturamas con **⌘Q** si está abierta. Desde Terminal, para obtener e instalar la versión 4.0.0, ejecuta lo siguiente.

```bash
git clone --branch v4.0.0 https://github.com/javiulacia/facturamas.git
cd facturamas
npm ci --prefix frontend
npm ci --prefix desktop
npm run install-app --prefix desktop
open /Applications/Facturamas.app
```

Si ya descargaste y descomprimiste las fuentes desde GitHub, abre en Terminal la carpeta que contiene `backend/`, `desktop/` y `frontend/`. Empieza por los comandos `npm ci`.

Para compilar sin instalar, sustituye los comandos de instalación y apertura por `npm run package:mac --prefix desktop`. Encontrarás la aplicación en `desktop/out/Facturamas-darwin-arm64/Facturamas.app`.

La firma local está pensada para tu Mac. Consulta las [instrucciones completas de compilación e instalación](README.md#compilar-e-instalar-en-macos) y el [proceso de distribución](desktop/README.md#firma-y-notarización).

## Primer inicio

1. Abre Facturamas desde Aplicaciones y autoriza el acceso con macOS.
2. En **Crea tu primer perfil**, selecciona **Sociedad** o **Autónomo**. Completa los datos de facturación y revisa la serie. Para recuperar un JSON, elige **Restaurar una copia** en esta misma pantalla.
3. Pulsa **Crear perfil**. En el resumen, selecciona **Añadir un cliente**, completa la ficha en la nueva pestaña y pulsa **Crear cliente**.
4. Abre **Nueva factura**, elige el cliente y añade conceptos, cantidades y precios. Revisa las fechas y los impuestos antes de emitirla.
5. En **Facturas**, busca un cliente para descargar sus PDF con **Descargar todas**.

Puedes añadir otro perfil desde la esquina inferior izquierda. La barra lateral se pliega con **⌘B**. Usa **⌘T** para abrir una pestaña, **⌘K** para buscar una vista y **⌃⌘L** para bloquear la aplicación.

Haz clic derecho en una pestaña superior y elige **Cerrar a la derecha** para conservar esa pestaña y las que están a su izquierda. **Cerrar todas** deja una pestaña nueva. Si alguna de las pestañas que vas a cerrar tiene cambios sin guardar, Facturamas pide confirmación una sola vez. También encontrarás estas opciones en el menú **…** de la pestaña activa.

## Configurar el IBAN y el logotipo

Abre **Configuración → Perfil y facturación** y comprueba el emisor de la cabecera. Los dos datos son opcionales.

1. En **Pago**, escribe el **IBAN** que quieres mostrar en las facturas.
2. En **Identidad**, pulsa **Elegir archivo** y revisa la miniatura. Si prefieres usar una imagen de internet, pega su enlace público directo en **URL del logotipo**.
3. Pulsa **Guardar configuración**. Si has usado una URL, Facturamas descarga la imagen en ese momento. En ambos casos guarda una copia local del logotipo para que puedas facturar sin conexión.

Elige una imagen **PNG, JPEG o GIF** de hasta **5 MiB**, **16 megapíxeles** y **8192 píxeles por lado**. Puedes mover el archivo original después de guardar.

Para sustituir la imagen, pulsa **Cambiar archivo**. Para dejar las nuevas facturas sin imagen, pulsa **Quitar logotipo** y guarda. **Descartar cambios** recupera los últimos valores guardados de todo el formulario, incluido el IBAN.

## Revisar las obligaciones fiscales y el acceso a Hacienda

Desde la 4.0.0, el calendario fiscal se puede consultar sin conexión a Internet y con la contabilidad desactivada.

1. Selecciona tu perfil. En **Configuración → Hacienda → Obligaciones fiscales**, elige el ejercicio y confirma el territorio. Introduce el alta fiscal de la actividad aunque los libros empiecen en otra fecha. Usa **No lo sé** si tienes dudas.
2. Pulsa **Guardar respuestas → Ver calendario**. Elige el ejercicio de la operación. Para consultar el cuarto trimestre de 2026, selecciona **2026** y **4T**, incluso si el plazo termina en 2027.
3. Abre **Por qué** en una fila. Allí puedes revisar una pregunta pendiente y consultar las instrucciones de la AEAT. La opción de comprobación manual guarda tu anotación para ese modelo y período.
4. Para vincular una identidad, vuelve a **Hacienda → Certificado digital**. Elige **Seleccionar del Llavero** o **Importar .p12 o .pfx**. Revisa el titular y la entidad antes de confirmar. Puedes consultar el calendario sin realizar este paso.
5. Pulsa **Probar conexión con la AEAT** para comprobar la identidad local y la conexión pública. Para identificarte, pulsa **Abrir la sede para verificar el acceso**. Selecciona el certificado en el navegador y comprueba el contribuyente y sus obligaciones en **Área personal → Mis datos censales → Mis obligaciones**.

Las respuestas y anotaciones se guardan en este Mac, por perfil y ejercicio, fuera de las copias JSON. El vínculo al Llavero se configura por perfil y Mac. Consulta la [guía de Hacienda](HACIENDA.md) para conocer el alcance, las fechas pendientes y las limitaciones de la comprobación.

## Configurar el bloqueo

Abre **Configuración → Seguridad** en la aplicación para Mac. Los ajustes se aplican a todos los perfiles de Facturamas de tu cuenta de macOS en este equipo. Las copias de los perfiles no incluyen estos ajustes.

1. En **Cómo desbloquear**, elige **Touch ID** si está disponible o usa la contraseña del Mac. También puedes crear un **PIN de Facturamas** de 6 a 12 dígitos o una **Contraseña de Facturamas** de 10 a 128 caracteres. En estos dos últimos casos, repite el valor en el campo de confirmación.
2. En **Cuándo bloquear**, configura las tres opciones de la tabla. En una instalación nueva están activadas.
3. Pulsa **Guardar seguridad** y autoriza el cambio en el diálogo de macOS. Si cancelas, se conserva la configuración anterior.
4. Prueba el método guardado con **Bloquear ahora** o **⌃⌘L**. Puedes bloquear la aplicación manualmente aunque desactives todas las opciones automáticas.

| Opción | Qué ocurre |
| --- | --- |
| **Pedir desbloqueo al iniciar Facturamas** | Si la desactivas, solo entrarás directamente tras salir con normalidad de la aplicación desbloqueada. Si quedó bloqueada, forzaste la salida o hubo un cierre inesperado, tendrás que identificarte. |
| **Bloquear por inactividad** | Elige 1, 5, 10, 15, 30 o 60 minutos sin interactuar con Facturamas. El valor inicial es de 5 minutos. Al actualizar, se conserva el intervalo anterior. |
| **Bloquear al suspender el Mac o bloquear la pantalla** | Decide si Facturamas también debe bloquearse en ambos casos. Al cambiar de usuario de macOS siempre se bloquea. |

También puedes cambiar el intervalo o desactivar el bloqueo por inactividad en **Facturamas → Bloquear tras inactividad**. macOS te pedirá autorización para guardar el cambio.

**Si olvidas tu PIN o contraseña**, usa la opción de macOS en la pantalla de bloqueo. Recuperarás el acceso sin modificar la credencial de Facturamas. Para sustituirla, vuelve a **Configuración → Seguridad** y pulsa **Cambiar PIN** o **Cambiar contraseña**.

## Leer el Resumen

Elige el año, el trimestre y, si usas más de una, la moneda. **Trimestre actual** vuelve al periodo de hoy. Los importes de distintas monedas se muestran por separado.

- **Facturado sin IVA** suma las bases de las facturas emitidas y pagadas. El total de las facturas incluye el IVA y descuenta las retenciones.
- **Resultado contable** muestra ingresos menos gastos registrados en el trimestre. Con la contabilidad desactivada verás el importe de los gastos registrados en su lugar.
- **IVA del trimestre** muestra la diferencia entre las cuotas devengadas y deducibles de los libros en euros, antes de compensaciones y ajustes. Pulsa la tarjeta para abrir el trimestre correspondiente. Si hay operaciones pendientes, revisa los importes parciales. Si se requiere revisión manual o las cuotas difieren del Mayor, la diferencia queda en blanco. Sin libros aplicables se muestra solo el IVA de las ventas.
- **Saldos pendientes** incluye todos los periodos. Con libros activos en euros se usa el importe que queda por cobrar o pagar después de los pagos parciales. Los pagos históricos por justificar se indican aparte. Sin libros se estiman los cobros según el estado de cada factura.
- Pulsa **Vencido** o **Próximos 7 días** para filtrar los cobros. El segundo filtro incluye hoy. Abre una fila para consultar la factura o registrar su cobro.

La **previsión mensual** combina importes facturados con presupuestos abiertos y emisiones programadas. Puedes alternar entre el gráfico y la tabla. La proyección anual incluye operaciones que aún podrían no materializarse.

## Trabajar con listados y fichas

En la barra lateral, elige una sección. Busca por texto o pulsa una cabecera de la tabla para ordenar. En ventanas estrechas, los registros se muestran como tarjetas.

| Sección | Abrir una ficha nueva | Qué puedes buscar |
| --- | --- | --- |
| [Clientes](https://github.com/javiulacia/facturamas/wiki/Agenda-y-finanzas) | **Nuevo cliente** | Nombre, NIF/CIF, dirección, localidad, código postal, país o correo. |
| [Contactos](https://github.com/javiulacia/facturamas/wiki/Agenda-y-finanzas) | **Nuevo contacto** | Nombre, empresa, cargo, teléfono o correo. |
| [Programaciones](https://github.com/javiulacia/facturamas/wiki/Presupuestos-y-programaciones) | **Nueva programación** o **Facturas → Programar** | Nombre de la programación, cliente, identificador fiscal, frecuencia o estado. |

Para editar una ficha, pulsa su nombre o el lápiz. El formulario se abre en otra pestaña. **Guardar cambios** actualiza la ficha y vuelve al listado. **Cancelar** pide confirmación si has hecho cambios. Si una ficha guardada no aparece, borra la búsqueda y comprueba el perfil activo.

Cada perfil tiene sus propios clientes y contactos. Desde la versión 3.9.3 se ha retirado la sincronización de la agenda entre perfiles. Las fichas que ya se habían sincronizado permanecen en cada agenda.

**Antes de guardar una programación**, revisa la primera emisión, el intervalo y el total estimado. La emisión automática está marcada por defecto e incluye las fechas pendientes. Desmárcala si quieres guardar la programación en pausa.

## Elegir la carpeta de justificantes

Abre el perfil que quieras configurar y entra en **Configuración → Gestión de datos → Justificantes de gastos**. Cada perfil tiene su propia subcarpeta, incluso si eliges el mismo destino para varios emisores.

1. Elige **Disco local** o **iCloud Drive**. Por defecto, Facturamas usa el disco local. Si iCloud Drive aparece desactivado, comprueba su disponibilidad en el Mac y pulsa **Volver a comprobar**.
2. Revisa la ruta propuesta. Para cambiarla, pulsa **Cambiar carpeta…** y elige o crea una carpeta en el destino seleccionado. Facturamas añade la subcarpeta del perfil. En la edición de la Mac App Store, pulsa **Elegir carpeta…** para autorizar iCloud Drive.
3. Pulsa **Guardar ubicación** y después **Mostrar en Finder** para comprobar el destino. Si quieres recuperar la ruta inicial, pulsa **Usar carpeta predeterminada** cuando esté disponible y guarda el cambio.

| Destino | Carpeta predeterminada de la distribución directa |
| --- | --- |
| Disco local | `~/Library/Application Support/Facturamas/Documentos/Gastos/Perfil-<id>` |
| iCloud Drive | `iCloud Drive/Facturamas/Gastos/Perfil-<id>` |

El cambio afecta a los [justificantes nuevos](#digitalizar-gastos) y a los que copies al reintentar una operación pendiente. Los archivos que ya se copiaron se quedan donde estaban. Si eliges iCloud Drive, puedes comprobar en Finder si macOS ha terminado de sincronizarlos.

## Guardar una copia y actualizar

En **Configuración → Copias de seguridad**, pulsa **Descargar copia del perfil**. Repite el proceso con cada perfil. Para copias automáticas, activa **Programar copias** si tienes iCloud Drive disponible, elige la carpeta, la frecuencia y la hora y guarda la programación.

El JSON v5 incluye los originales adjuntos a los gastos. La restauración recupera esos documentos en Facturamas y conserva los ajustes de carpetas del Mac de destino. Para obtener un archivo restaurado, descárgalo desde **Gastos**. La copia de un justificante en una carpeta es independiente de la copia de seguridad completa del perfil.

La base de datos se guarda en `~/Library/Application Support/Facturamas/`. Cada actualización conserva los datos y la aplicación anterior. Para seguir el desarrollo desde `main`, consulta [cómo actualizar una instalación](README.md#actualizar-una-instalación).

## Eliminar datos de un perfil

En **Configuración → Gestión de datos**, bajo **Justificantes de gastos**, encontrarás **Eliminar datos**. Cada opción afecta a **todos los registros de la categoría elegida en el perfil activo**. La operación es irreversible.

1. Abre **Copias de seguridad** desde ese panel y pulsa **Descargar copia del perfil**. Comprueba que tienes el JSON del emisor correcto.
2. Vuelve a **Gestión de datos** y elige una de las opciones de la tabla. El primer clic abre un diálogo de confirmación.
3. Comprueba el nombre del perfil y lee las consecuencias. Para salir sin borrar nada, pulsa **Cancelar** o la tecla **Esc**.
4. Si quieres continuar, escribe exactamente `ELIMINAR`, en mayúsculas y sin espacios, y pulsa el botón de la categoría elegida, por ejemplo **Eliminar clientes**.

| Opción | Efecto en el perfil activo |
| --- | --- |
| **Eliminar facturas** | Borra todas las facturas y reinicia su numeración. Con la contabilidad activa, Facturamas rechaza esta operación y mantiene las facturas y su numeración. |
| **Eliminar clientes** | Borra todas las fichas de clientes. Se conservan las facturas. |
| **Eliminar contactos** | Borra todas las fichas de contactos. Se conservan los clientes. |

## Si algo falla

| Síntoma | Qué comprobar |
| --- | --- |
| Terminal no encuentra `node`, `npm` o `go` | Comprueba los [requisitos del Mac](README.md#1-preparar-el-mac) y abre de nuevo Terminal tras instalar las herramientas. |
| El instalador pide cerrar la aplicación | Sal con **⌘Q**. Cerrar solo la ventana mantiene Facturamas en el Dock. |
| El instalador no puede intercambiar las dos versiones | Comprueba los permisos de Aplicaciones y que el proyecto esté en el mismo volumen. |
| Hay una cuenta atrás en la pantalla de bloqueo | Tras varios intentos incorrectos puedes esperar a que termine el plazo o desbloquear con macOS. |
| El Llavero muestra un aviso de «Safe Storage» | Es una autorización independiente de macOS. El PIN o la contraseña de Facturamas solo sirven para desbloquear la aplicación. |
| No se guarda el logotipo | Comprueba el [formato y los límites de la imagen](#configurar-el-iban-y-el-logotipo). Si la URL abre una página web o exige iniciar sesión, descarga la imagen y selecciona el archivo en **Identidad**. |
| Un gasto muestra **Copia pendiente** | Comprueba los permisos, el espacio y la disponibilidad de la carpeta. Si hace falta, cambia la ubicación en **Gestión de datos**. Pulsa **Reintentar copia** en **Gastos**. El gasto y el adjunto ya están guardados en Facturamas. |
| Los servicios locales no arrancan | Comprueba que otra instancia no esté usando los puertos 5174, 3001 o 27027. Mantén intacta la carpeta de datos. |

## Borradores con Apple Intelligence

1. En **Configuración → Apple Intelligence**, comprueba el estado del modelo y activa el asistente en el perfil deseado. La opción empieza desactivada. Si el Mac es incompatible, se deshabilita y se oculta el acceso lateral.
2. En **Asistente**, elige **Factura** o **Presupuesto**. También puedes pulsar **Crear con IA** en un formulario nuevo.
3. Describe una línea en el orden que prefieras. Por ejemplo, «A Taller Norte le hice tres horas y media de soporte a 50 €/h» o «Hazme una factura de 1.250 € a Taller Norte por la web». Usa la moneda del perfil y precios sin IVA. Puedes añadir «pago a 30 días». Pulsa **Preparar borrador**.
4. Comprueba el cliente, el concepto, las cantidades, las fechas y los impuestos. Si hay varias coincidencias o falta información, completa la ficha. Solo se guarda al confirmar el formulario.

Un precio cerrado se propone como **Servicio**. Para facturar por horas indica la cantidad y la tarifa por hora. Si hay varias tarifas, añade las otras líneas en el formulario o por turnos en **Chat**. Ante un importe con IVA incluido, el asistente pide que indiques la base. El modelo puede equivocarse. La frase permanece en memoria durante la revisión. El asistente local funciona sin claves de API ni servicios de IA externos.

## Chat del asistente

Abre **Asistente → Chat** y escribe «hola» o «¿qué puedes hacer?». También puedes elegir una tarjeta y editar el ejemplo antes de enviarlo. **Intro** envía el mensaje y **Mayús + Intro** añade una línea. Pulsa el lápiz de un mensaje para volver a usarlo. **Cancelar** detiene la respuesta y recupera lo que habías escrito.

### Crear una factura en varios mensajes

1. Escribe «Quiero hacer una factura». El asistente te pregunta por los datos que falten.
2. Responde en mensajes separados con «Taller Norte», «soporte», «8 horas» y «65». Al pedirte la tarifa por hora, interpreta «65» en la moneda del perfil. Para un servicio a precio cerrado puedes indicar «precio fijo 500».
3. Corrige el borrador con «mejor 6 horas» o añade «pago a 30 días». Comprueba la propuesta **Sin guardar** y pulsa **Revisar factura**. Confirma los datos e impuestos en el formulario. El chat no emite ni envía documentos.

También puedes describir el trabajo de una vez con «Prepara un presupuesto para Taller Norte por 850 € de diseño». Para una programación indica la frecuencia, por ejemplo «Prepara una factura de mantenimiento por 500 € para Taller Norte cada día 1».

### Corregir una propuesta sin empezar de nuevo

| Tu mensaje | Qué comprobar en la propuesta |
|---|---|
| A Taller Norte le dediqué ocho horas al soporte, a 65 la hora | Ocho horas de soporte y 520 € de base en un perfil en euros. |
| Perdona, al final fueron seis | Seis horas a 65 €, con una base de 390 €. |
| Que sea presupuesto y dale 30 días de validez | El presupuesto mantiene el cliente, el concepto y la base. La validez se calcula desde la fecha de emisión. |

Pulsa **Deshacer último cambio** o pide que deshaga el último cambio para restaurar el estado anterior de la propuesta. El azul señala los datos modificados. Los importes se expresan sin IVA y en la moneda del perfil. **Revisar presupuesto** o **Revisar factura** abre el formulario para comprobar los datos antes de guardar.

- Para sumar en lugar de sustituir, escribe «Súmale dos horas». Si el documento tiene varias líneas, indica cuál quieres corregir, por ejemplo «Línea 2: 4 horas».
- Añade una línea cada vez con «Añade otra línea de 2 horas de diseño a 40 €/h». Todas las líneas del documento deben usar la misma unidad. Para un descuento, confirma el precio final sin IVA en el formulario.
- Pulsa **Comprobar cliente** si hay varias fichas con el mismo nombre. Elige por NIF o completa la selección en el formulario. Para cambiar el destinatario, escribe «Cambia el cliente a Taller Sur». Elige si quieres conservar los conceptos y sus precios o empezar sin ellos. Al cambiar de cliente se reinicia el plazo.
- Para dejar atrás la propuesta y empezar de cero, pulsa **Limpiar conversación**. Los cambios sin guardar pertenecen a la pestaña. Los controles de historial de facturación y de repetición requieren una petición expresa.

### Encontrar la ficha sin perder el presupuesto

Puedes interrumpir una propuesta para comprobar el destinatario. Prueba este ejemplo con nombres de tu propio perfil.

1. Pide un presupuesto para un cliente por un importe, aunque solo recuerdes una parte del nombre.
2. Pide que busque la ficha y use la razón social. Si solo quieres verla, pide una consulta. La búsqueda admite fragmentos de nombre y varias palabras en distinto orden. Escribe al menos tres letras o cifras. Para el NIF o el correo, usa el dato completo.
3. Si hay varias empresas, pulsa **Elegir cliente** o añade otra parte del nombre en el mensaje siguiente. Para cambiar el destinatario de una propuesta comprobada, confirma qué datos quieres conservar. Un resultado vacío mantiene el borrador.
4. Si necesitas situarte, pregunta en qué estabais trabajando. Revisa el nombre, el NIF y la base en la propuesta. Añade el concepto y pulsa **Revisar presupuesto** cuando esté listo.

Cada pestaña conserva una propuesta y hasta cuatro intercambios recientes para el modelo local. Los datos de las fichas se aplican en la interfaz. **Limpiar conversación**, cambiar de perfil o cerrar la pestaña descarta el contexto.

### Preguntar y continuar

Para ver clientes con facturas pendientes, prueba «Dime quién me debe dinero». El listado suma importes de facturas. Para comprobar saldos tras pagos parciales, abre **Cobros y pagos**. Si preguntas cuánto te han retenido en las facturas del año, comprueba que la respuesta indica **Retenciones** y el periodo adecuado.

Prueba «¿Cómo descargo las facturas de un cliente?» y continúa con «¿Y si son varias?». Para trabajar con tus cifras, pregunta «¿Cuánto he facturado este mes?» y concreta el periodo o el estado en otro mensaje. Revisa los filtros que aparecen junto a la respuesta.

El modelo de Apple genera los saludos y la ayuda. Las frases de una respuesta pueden aparecer progresivamente. Si una pregunta se interpreta mal, vuelve a editarla o utiliza el modo de la operación. Revisa cualquier propuesta antes de confirmarla.

Cada conversación tiene su propia sesión local. La pestaña muestra hasta 20 intercambios en memoria. Al cambiar de perfil, cerrar la pestaña o pulsar **Limpiar conversación**, se descarta ese historial. Bloquear Facturamas interrumpe la generación. Al volver, el asistente puede recuperar hasta cuatro intercambios recientes, con un resumen de cada operación. La aplicación mantiene las filas de informes y las fichas del perfil fuera del historial del modelo.

## Repetir una factura en varios pasos

1. En **Asistente → Chat**, pide «Busca al cliente Taller Norte». Cuando haya un solo cliente identificado por NIF, continúa con «Hazle a este cliente la misma factura que el mes pasado». También puedes empezar con «Repite la última factura de Taller Norte» o «Repite la factura A-00028».
2. Pulsa **Elegir** junto a la factura de origen. Si varias tienen la misma fecha o secuencia, revisa el número completo y el NIF. Con más de diez coincidencias, concreta el número.
3. Comprueba los conceptos, cantidades, precios e impuestos. Si la factura es por horas, puedes añadir una línea de horas adicionales y elegir su tarifa entre las líneas positivas del documento.
4. Pulsa **Revisar nueva factura**. El formulario usa la ficha vigente y comienza con emisión y vencimiento de hoy, sin pagos, notas ni archivos anteriores. Revisa la serie y los impuestos. El número nuevo se asigna al emitir. Si solo querías comprobar el importe, cierra el borrador sin guardarlo.

El asistente comprueba perfil, emisor, moneda, cliente e importes del original. Si no puede verificarlos, revisa la ficha o prepara el documento manualmente. El original se conserva. Una referencia a «este cliente» usa únicamente la búsqueda o consulta de facturas inmediatamente anterior en el chat.

## Prever las facturas recurrentes de un mes

Escribe «Prepara las facturas recurrentes de diciembre». Confirma el mes y año en el selector y pulsa **Consultar previsión**. El año predeterminado es el de la próxima aparición del mes, incluido el presente. Se muestran todas las programaciones activas del perfil desde su próxima fecha registrada. Se excluyen las finalizadas o en pausa.

Pulsa **Revisar programación** para abrir la ficha. Para regresar, selecciona de nuevo la pestaña del chat. **Descartar previsión** retira el resultado. La previsión no emite facturas ni cambia las próximas fechas. La generación habitual de facturas vencidas sigue funcionando al entrar en el listado general de Programaciones.

## Reutilizar tarifas y conceptos

En **Chat**, pide «Prepara una factura de ocho horas de soporte para Taller Norte a mi tarifa habitual». Si falta el cliente, el concepto o el precio de una factura o presupuesto, pulsa **Consultar historial** en la propuesta. Cuando falte el nombre, indica un NIF, un nombre o al menos tres letras. Si hay homónimos, concreta el NIF.

Verás hasta tres sugerencias con su factura de origen y fecha. Se usan facturas emitidas o cobradas del mismo perfil, cliente y moneda. Se distinguen las tarifas por hora y los servicios de una unidad. Pulsa **Revisar con…** para completar solo los campos que falten. Comprueba el NIF y el precio actual antes de guardar. Las horas, los impuestos y los plazos no se heredan.

**Desde 3.4.2** · Si ya elegiste la ficha, la búsqueda usa su NIF aunque el cliente haya cambiado de nombre. Las opciones se ordenan por número de facturas distintas y, en caso de empate, por fecha. Una tarifa frecuente puede estar desactualizada. Comprueba el último documento de cada opción. Con la ficha elegida, **Usar en el chat** permite seguir editando y **Deshacer último cambio** restaura el borrador anterior.

**Olvidar sugerencias** descarta la consulta. La memoria se calcula al solicitarla, sin crear otra base de datos ni enviar las facturas al modelo. Las facturas originales se conservan.

## Consultar datos del perfil

En **Chat** y **Consultar facturas**, pulsa un ejemplo para cargarlo en el cuadro de texto. Puedes editarlo antes de enviarlo. Las consultas de la tabla leen datos del perfil activo y muestran hasta 20 coincidencias. Pulsa una fila para abrir la ficha o el documento.

| Petición | Qué muestra |
| --- | --- |
| Busca al cliente Taller Norte | Nombre, NIF y correo. Puedes buscar también por NIF o correo. |
| ¿Está cobrada la factura n.º 28? | Estado actual y total final de cada coincidencia. Para distinguir series escribe el número completo. |
| ¿Qué presupuestos tengo abiertos? | Borradores, enviados y aceptados sin convertir. Para ver solo los enviados, pide «Presupuestos pendientes de respuesta». |
| Próximas programaciones | Siguiente fecha de cada programación activa, incluidas las atrasadas. La consulta no ejecuta la emisión. |

Cuando coincidan varios clientes, pulsa **Elegir cliente** en la fila que corresponda. Si no se puede distinguir el NIF, precisa la búsqueda. Estas consultas no envían fichas al modelo. Una nueva consulta sustituye los filtros de la anterior y conserva la propuesta en curso. Para actualizar los resultados, repite la petición.

## Explorar el trimestre

1. En **Asistente → Chat**, pregunta «¿Cómo vamos este trimestre?» o indica uno concreto, por ejemplo «¿Cómo vamos el primer trimestre de 2026?». Comprueba las fechas y la moneda. El asistente lee los datos registrados sin emitir facturas programadas.
2. Continúa con «¿Y el IVA?». Después de un resumen se consultan los libros. Tras una búsqueda de ventas de un cliente, se mantiene el cliente y se muestra el IVA de sus facturas. Comprueba siempre la fuente y el estado de los libros.
3. Escribe «Compáralo con el anterior». Para el primer trimestre de 2026, la referencia es el cuarto trimestre de 2025. Se muestran los dos periodos y la variación de los importes disponibles. Con referencia cero o negativa se omite el porcentaje.

También puedes comparar ventas tras una consulta de un mes, trimestre o año. Se mantienen los filtros y se separan las monedas. Los saldos pendientes de cobro y de pago son saldos actuales de todos los periodos. Revisa los pagos parciales en **Cobros y pagos**.

## Consultas contables en el chat

Activa primero la contabilidad del perfil desde **Configuración**. En **Asistente → Chat** puedes pedir lo siguiente.

- **«Explícame el IVA de este trimestre»** desglosa las cuotas de ventas contabilizadas, el IVA autorrepercutido y el deducible. La diferencia se muestra si los datos lo permiten. Contrástala con el cierre del trimestre. El importe a ingresar puede variar por compensaciones y otros ajustes.
- **«¿Qué resultado contable tuve en 2025?»** muestra ingresos, gastos y resultado del Diario. Sin periodo explícito, se toma el trimestre actual para el IVA y el resultado.
- **«Gastos sin contabilizar»** y **«Movimientos sin conciliar»** muestran el recuento y hasta ocho ejemplos. Sin fechas se consultan los pendientes desde el inicio de los libros. Puedes acotar a un mes, trimestre o año.

Estas consultas utilizan los libros del perfil completo. Se avisa si faltan operaciones por revisar o si el periodo empezó antes que los libros. Para ver solo el IVA de las facturas de un cliente, usa **Consultar facturas**. El asistente no contabiliza, liquida, concilia ni presenta declaraciones.

## Consultas de facturación

En **Asistente → Consultar facturas** puedes preguntar «¿Cuánto facturé sin IVA a Taller Norte en octubre de 2025?» y continuar con «en noviembre» o «las pendientes». La pestaña conserva los filtros anteriores que no cambies en la continuación. Una pregunta independiente como «¿Cuánto me deben?» inicia otra consulta. Comprueba los filtros y el tipo de importe encima de cada resultado.

- El periodo corresponde a la fecha de emisión. Puedes usar «entre enero y marzo de 2025», «cuarto trimestre de 2025», «4T de 2025» o «lo que va de año». Una consulta nueva con un mes sin año usa el año actual.
- Por defecto se suma el total final de las facturas por moneda, con IVA y después de retenciones. Para contrastar el **Resumen**, pregunta «¿Cuánto he facturado sin IVA este trimestre?». También puedes pedir la cuota de IVA de ventas o las retenciones por separado. Si indicas una moneda, por ejemplo «facturas de más de 500 €», solo verás facturas de esa moneda.
- Los cobros se clasifican por el estado actual de las facturas. Se suma el importe completo de cada una. Para consultar el saldo tras cobros parciales, usa **Cobros y pagos**. El IVA de ventas tampoco incluye el IVA deducible de compras.
- El filtro de cliente busca parte del nombre o NIF. Si el nombre se parece a un mes, escríbelo entre comillas. Abre una fila para consultar el documento o pulsa **Descargar ZIP** si todas las filas son del mismo cliente.
- La pestaña conserva las últimas 20 respuestas en memoria hasta que salgas del modo de consulta o pulses **Limpiar conversación**. Repite la pregunta para actualizar los datos.

## Digitalizar gastos

Puedes adjuntar un **PDF, PNG o JPEG de hasta 6 MiB** por gasto. Selecciona el perfil y abre **Gastos**.

- **Entrada manual.** Pulsa **Nuevo gasto → Adjuntar justificante** o arrastra el archivo al formulario. Para añadir un archivo a un gasto editable, abre **Detalle**. Puedes hacerlo sin activar Apple Intelligence.
- **Con Apple Intelligence.** Pulsa **Digitalizar con IA** o arrastra el archivo al recuadro de digitalización. El lector prepara un borrador con el original adjunto. Admite PDF de hasta tres páginas e imágenes de hasta 24 megapíxeles con un máximo de 8192 píxeles por lado.

Revisa el proveedor, el NIF, el número, la fecha, la moneda, la base, el IVA, el total y la categoría. Comprueba el nombre del archivo. Puedes pulsar **Cambiar archivo** o **Quitar selección** antes de guardar. Al cancelar el borrador se descarta la selección.

Pulsa **Guardar**. Facturamas registra el gasto y su adjunto y copia el archivo en la [carpeta del perfil](#elegir-la-carpeta-de-justificantes). Si aparece **Copia pendiente**, revisa el destino y pulsa **Reintentar copia** en el mismo gasto.

En la columna **Justificante**, pulsa **PDF**, **PNG** o **JPEG** para descargar el original desde Facturamas. Para reemplazarlo, abre **Detalle → Sustituir justificante** y guarda. Sustituir el justificante o eliminar el gasto conserva las copias que ya están en otras carpetas.

Las digitalizaciones antiguas que solo guardaron los campos del gasto carecen del archivo original. Si aún lo tienes y el gasto admite edición, puedes adjuntarlo desde **Detalle**.

## Conciliación, análisis y programaciones

**Banco → Revisar conciliación** incluye todos los movimientos del perfil aunque hayas filtrado la lista. Revisa las sugerencias por importe, moneda, fecha y referencia, abre la factura y comprueba el cobro antes de cambiar su estado. Los avisos muestran coincidencias ambiguas, posibles duplicados e importes inusuales. Los totales incluyen los posibles duplicados. Esta revisión usa reglas locales y está disponible sin IA.

En **Asistente → Consultar facturas → Comparar años**, elige el año de referencia y el año que quieres comparar. También puedes escribir «Compara la facturación de este año con el anterior». La comparación agrupa por moneda y año de emisión. La columna de cobros refleja el estado actual de las facturas emitidas ese año.

Para preparar una emisión periódica, elige **Asistente → Programación** y escribe «Para Taller Norte, mantenimiento por 500 € cada día 1». También se admiten «cada lunes» y «cada 2 meses». Indica un solo concepto y una frecuencia. Comprueba el cliente, el importe y las fechas. Si falta un día concreto, tendrás que elegir la primera fecha. La programación empieza en pausa. Activa la emisión automática solo cuando quieras que se ejecute.

## Siri, Atajos y redacción asistida

Con la aplicación instalada y abierta al menos una vez, busca **Facturamas** en Atajos. Si macOS ha indexado la extensión, prueba estas frases en Siri.

| Frase | Destino | Enlace para «Abrir URL» |
| --- | --- | --- |
| Abre el asistente de Facturamas | Asistente | `facturamas://assistant` |
| Prepara una factura en Facturamas | Borrador de factura | `facturamas://assistant/invoice` |
| Prepara un presupuesto en Facturamas | Borrador de presupuesto | `facturamas://assistant/budget` |
| Abre las consultas de Facturamas | Consultas | `facturamas://assistant/query` |

Los accesos solo abren una vista. Desbloquea Facturamas y comprueba el perfil antes de continuar. Si aún no aparecen las acciones, crea un atajo con **Abrir URL** y uno de los enlaces de la tabla. Para generar texto se requiere un Mac compatible y activar la opción en **Configuración → Apple Intelligence**.

- Al editar una línea con texto, pulsa **Mejorar descripción**. Lee la propuesta y pulsa **Aplicar cambio** o **Descartar**. El asistente rechaza cambios en las cifras detectadas.
- En la vista de una factura pendiente con importe positivo, pulsa **Redactar recordatorio de cobro**. El modelo prepara una frase de cortesía. Facturamas incorpora los datos de la factura al borrador. Revisa el resultado y pulsa **Copiar borrador**. El envío queda en tus manos.

### Saldos verificados y contexto por perfil (3.4.2)

En un recordatorio de cobro o en la revisión bancaria, comprueba el importe restante. Con contabilidad activa se contrasta con el diario y se descuentan los pagos parciales. Si el saldo no se puede verificar, se omite la propuesta. Sin libros se utiliza el total de la factura pendiente.

Si modificas datos en otra pestaña, vuelve a consultar las tarjetas marcadas como desactualizadas. Se conserva el borrador en curso. Los registros antiguos con estado `draft` se conservan en las copias y se excluyen del listado operativo y de los informes de ventas.

### Retomar tareas en el chat (3.5.0)

Prepara un presupuesto, busca una ficha y consulta tus ventas. Pulsa **Borrador** para recuperar el trabajo, **Ventas** para continuar con los mismos filtros o **Clientes** para precisar la búsqueda. Si hay varias referencias posibles, el asistente puede pedirte que elijas. Revisa las cifras con una consulta nueva.

Al pasar a otro modo del asistente, el chat y la consulta de facturas conservan por separado su estado en la pestaña. **Limpiar conversación** vacía el modo actual. Al cerrar la pestaña o cambiar de perfil se descarta la conversación.

### Buscador local y selección de clientes (3.6.0)

Pulsa **Buscar**, escribe parte del nombre, el NIF, un número de documento o un concepto y filtra por categoría. Abre el resultado o elige un cliente para el borrador. Puedes recorrer los resultados con las flechas y cerrar con Escape sin perder el mensaje que estabas escribiendo.

La búsqueda tiene en cuenta acentos, formas jurídicas y errores tipográficos. Las sugerencias ambiguas se muestran para elegir. Banco, gastos y proveedores abren el listado correspondiente. Si una fuente no responde, el panel lo indica y permite reintentar. El índice temporal se descarta al cerrar el buscador.

### Memoria opcional por perfil (3.7.0)

Activa **Configuración → Apple Intelligence → Memoria** y pulsa **Elegir cliente** para crear o editar una preferencia. En el chat, tras verificar la ficha, puedes usar **Recordar alias**. Una coincidencia por alias siempre requiere elegir la ficha. Para utilizar los valores propuestos, pulsa **Aplicar preferencia**. Se respetan los precios ya indicados, las unidades y la moneda. El plazo de pago solo se propone en facturas.

**Olvidar** elimina una preferencia y **Borrar memoria del perfil** elimina todas las del perfil actual. Desactivar la memoria conserva los datos. Se guardan en el almacenamiento local de la aplicación, fuera de las copias JSON. Una restauración desde la interfaz borra las preferencias afectadas. No se guarda la conversación ni se entrena el modelo de Apple.

### Trabajos similares con fuentes verificables (3.8.0)

Abre **Conceptos** y escribe, por ejemplo, «formación en idiomas». Acota las fechas si lo necesitas. Puedes desactivar los sinónimos. Las coincidencias directas aparecen primero. Las aproximadas indican qué término las ha encontrado. Abre el número de factura para revisar el origen y la tarifa.

Con una ficha verificada y el concepto vacío en un borrador de una sola línea, pulsa **Usar solo concepto** sobre una factura de ese cliente. Se conserva el precio del borrador. El modelo recibe únicamente el texto que escribes para buscar. Las líneas históricas se comparan en la aplicación.

### Análisis financiero desde el asistente (3.9.0)

Pulsa **Análisis** o pregunta «¿Cuál es mi rentabilidad operativa en 2025?», «¿Cuánto cobraré en los próximos 30 días?» o «Explícame el último asiento». También puedes revisar concentración de clientes, gastos por proveedor, anomalías y posibles duplicados, riesgo de impago y comparativa anual. Al consultar otro año o plazo se releen los datos del perfil. Las cifras se calculan localmente.

La previsión supone cobro al vencimiento a 7, 30 o 90 días. En el panel puedes introducir el saldo inicial y los pagos previstos para simular la tesorería. El riesgo se basa en la antigüedad de las deudas. Las alertas de gastos requieren revisión. El margen operativo es una aproximación del diario en euros. Comprueba los periodos parciales y los documentos sin contabilizar. Los informes son de lectura y no generan asientos.

## Contabilidad por perfil

Haz una copia y abre la pestaña **Configuración → Configuración contable**. También puedes entrar desde **Revisión contable → Configurar contabilidad**. Elige la actividad y la fecha inicial de cada emisor. Revisa primero una venta, vincula una recibida a su gasto y concilia los cobros y pagos. Consulta los [pasos y límites de cada versión](CONTABILIDAD.md).

En **Cuentas y registro → Plan contable** puedes ver el plan elegido. Con la contabilidad activa, pulsa **Ver cuentas** o entra en **Contabilidad → Sumas y saldos** y marca **Incluir cuentas sin movimientos**. Verás las cuentas del perfil. Pulsa un código para consultar su Mayor. El listado inicial es parcial y común a los dos planes. El selector queda bloqueado cuando ya hay asientos, activos o trimestres cerrados.

**2.4.0** · Resumen trimestral, configuración contable integrada y cierre de varias pestañas. Los perfiles y las copias v5 se conservan sin conversión.

**2.3.0** · Compras con tratamientos específicos, anticipos de clientes y conciliación posterior con el banco. Nuevas hojas de trabajo para el criterio de caja y la estimación objetiva.
