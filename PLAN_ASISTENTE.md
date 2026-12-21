# Plan de desarrollo del asistente de Facturamas

**Plan y resultados para macOS · 21 de diciembre de 2026**

Punto de partida [3.1.0, commit 0ef4db9](https://github.com/javiulacia/facturamas/tree/v3.1.0). Se entregaron las tres iteraciones en la serie 3.x. El calendario conserva la estimación original. Las mediciones y sus límites figuran al final.

El [inventario de componentes y plan de personalización local](ARQUITECTURA_IA.md) recoge los cambios de desarrollo posteriores a 3.4.1. Las mediciones de este documento corresponden a las entregas indicadas.

## 1. Qué debería poder hacer el usuario

Abrir **Asistente → Chat**, explicar lo que necesita con sus propias palabras y continuar sin repetir el cliente, el periodo ni los detalles del trabajo. Apple Intelligence interpreta la conversación. Facturamas resuelve las referencias, consulta los datos del perfil, calcula los importes y conserva la decisión de guardar en el formulario.

Tres conversaciones servirán de demostración en cada entrega.

| Conversación | Resultado que se debe comprobar |
|---|---|
| «Buenas, acabo de empezar con esto» → «Tengo que cobrar un trabajo» → «¿Qué datos me hacen falta?» | Orientación natural y una pregunta útil si falta contexto. Distinguir entre preparar la factura y gestionar el cobro de una ya emitida. Ninguna lectura de facturas para saludar o explicar la aplicación. |
| «¿Cómo vamos este trimestre?» → «¿Y el IVA?» → «Compáralo con el anterior» | Mostrar resumen, desglose de libros y variación trimestral. Conservar periodo, fuente y moneda. Permitir abrir los documentos que explican cada cifra. |
| «A Taller Norte le dediqué ocho horas al soporte, a 65 la hora» → «Perdona, al final fueron seis» → «Que sea presupuesto y dale 30 días de validez» | Una sola propuesta con seis horas a 65 €, base de 390 € en el perfil de prueba EUR, mismo cliente y concepto. Revisar la validez en el formulario. Ninguna emisión ni reserva de número. |

## 2. Qué limita la versión 3.1.0

| Dónde | Comportamiento actual | Cambio previsto |
|---|---|---|
| [dialogue.ts en 3.1.0](https://github.com/javiulacia/facturamas/blob/v3.1.0/frontend/src/assistant/dialogue.ts) y [conversation.ts](frontend/src/assistant/conversation.ts) | Varias expresiones regulares responden al saludo, deciden si se pide ayuda o desvían la consulta antes de que intervenga el modelo. | En Chat, entregar al modelo el mensaje completo, incluidos saludos combinados con una petición. Conservar validaciones de negocio. |
| [assistant.mjs](desktop/mac/assistant.mjs) y [Assistant.swift](desktop/native/Assistant.swift) | Electron lanza un proceso por petición. Swift crea una sesión nueva y devuelve una respuesta completa. La interfaz recompone hasta cuatro intercambios generales en 4.000 caracteres. | Mantener una sesión por conversación, con cancelación y mensajes progresivos. Conservar el proceso de una sola petición para tareas independientes como digitalizar gastos. |
| [Queries.tsx](frontend/src/assistant/Queries.tsx) | La vista muestra hasta 20 intercambios. Después de una consulta contable se pierde el periodo como referencia para la siguiente pregunta. | Separar los mensajes visibles, el historial del modelo y el estado de trabajo verificado. |
| [comparison.ts](frontend/src/assistant/comparison.ts) y [reports.ts](frontend/src/assistant/reports.ts) | Ya hay comparación anual de ventas y filtros de seguimiento. Falta comparar la última métrica de dos trimestres. | Resolver el periodo relativo desde el último resultado válido y reutilizar las mismas fuentes en ambos periodos. |
| [draftTurns.ts](frontend/src/assistant/draftTurns.ts) | Las correcciones dependen de cómo se formule cada campo. | Interpretar la corrección como un cambio parcial y validar qué campos pueden modificarse. |

## 3. Orden de entrega

Estimación inicial para una persona familiarizada con Electron, React y Swift, con acceso a un Mac compatible. **22–32 jornadas de desarrollo y pruebas**, aproximadamente entre cinco y siete semanas. Revisar la estimación al terminar el prototipo. Las jornadas incluyen pruebas y documentación de cada fase.

| Hito propuesto | Esfuerzo | Resultado visible |
|---|---:|---|
| Prueba técnica sobre 3.1.0 | 2–3 días | Medición reproducible de la versión actual y de una sesión nativa con varios turnos. |
| **3.2.0** · Conversación natural | 6–8 días | Saludos, preguntas, aclaraciones y ayuda generados en el Mac, con memoria por pestaña y respuesta progresiva. |
| **3.3.0** · Consultas con contexto | 7–11 días | Ventas, clientes, IVA, datos contables y comparaciones verificables desde la conversación. |
| **3.4.0** · Borradores y correcciones | 7–10 días | Preparación, cambios de criterio y revisión de documentos en varios mensajes. |

### Prueba técnica · Decidir con mediciones

1. Preparar las conversaciones ficticias del apartado 5. Registrar la ruta, las herramientas solicitadas, los campos obtenidos y el tiempo de respuesta de la 3.1.0. Clasificar los fallos por interpretación, pérdida de contexto, consulta o presentación.
2. Probar las mismas frases con una [LanguageModelSession](https://developer.apple.com/documentation/foundationmodels/languagemodelsession) reutilizada. Incluir una sesión de 30 turnos, dos pestañas simultáneas, cancelación, bloqueo y caída del proceso. Comprobar qué API está disponible con el SDK y el macOS mínimo de la integración.
3. Ensayar una herramienta de lectura con datos ficticios. Comparar la [invocación de herramientas de Apple](https://developer.apple.com/documentation/foundationmodels/expanding-generation-with-tool-calling) con una [petición estructurada mediante generación guiada](https://developer.apple.com/documentation/foundationmodels/generating-swift-data-structures-with-guided-generation). Usar el mismo validador para ambas. Adoptar la opción que menos consultas erróneas produzca y, en caso de empate, la de menor latencia y complejidad.

**Decisión de salida** · Documentar resultados y límites en el Mac de pruebas. Si el modelo confunde ayuda y acceso a datos, exigir una aclaración antes de la lectura dudosa. Mantener el modo específico disponible hasta superar las pruebas.

### 3.2.0 · Dar continuidad a la conversación

- **Swift.** Añadir un modo de conversación al ejecutable actual. Mantenerlo activo mientras haya chats abiertos. Crear una sesión independiente por conversación y serializar los turnos de cada una. Comprobar modelo disponible, español y activación por perfil. En equipos incompatibles conservar los formularios manuales.
- **Electron.** Ampliar [preload.cjs](desktop/preload.cjs) y el servicio del asistente con operaciones para abrir, preguntar, cancelar y cerrar. Usar entrada y salida estándar con mensajes JSON delimitados, identificadores de sesión y turno, límites de tamaño y tiempo de espera. Rechazar peticiones de una ventana bloqueada y descartar respuestas tardías. Mantener los permisos actuales del Mac.
- **React.** Retirar `smallTalk` y la selección por patrones de saludo y ayuda. Sustituirlas por una decisión del modelo entre responder, pedir aclaración o solicitar una operación admitida. Durante la transición, delegar las operaciones en los módulos existentes. Un fallo de interpretación debe ofrecer aclaración o un modo manual, sin lanzar una búsqueda general.
- **Experiencia de uso.** Para la ayuda, actualizar una única burbuja con la última [respuesta parcial de Apple](https://developer.apple.com/videos/play/wwdc2025/286/). Ofrecer detener, editar y reintentar. Validar las frases antes de mostrarlas para evitar que aparezcan importes inventados o falsas confirmaciones de guardado, incluso de forma transitoria. En operaciones con datos, mostrar el progreso y esperar al resultado validado antes de presentar cifras o botones.
- **Ayuda fiable.** Preparar una guía local breve a partir de [la guía rápida](GUIA_RAPIDA.md), con nombres de vistas y acciones existentes. Para dudas fuera de ese alcance, reconocer el límite y pedir la información que falta.

**Aceptación** · «Hola» y sus variantes llegan al modelo sin consultar la API. «Hola, quiero preparar una factura» conserva la petición completa. «¿Cómo descargo las facturas de un cliente?» → «¿Y si son varias?» explica la descarga en ZIP. Las pruebas deben observar las llamadas y el sentido de la respuesta, sin exigir una frase literal. Verificar que cambiar de pestaña mantiene el hilo correcto y que limpiar el chat lo elimina.

### 3.3.0 · Conectar el chat con datos verificables

El modelo podrá proponer una herramienta y argumentos. La aplicación comprobará el perfil, las referencias, los filtros y el alcance antes de leer. El modelo carecerá de acceso directo a MongoDB, credenciales, rutas de archivos y métodos HTTP arbitrarios.

Por ejemplo, para «Compáralo con el anterior» el modelo solo tiene que identificar que se pide una comparación con el periodo anterior. Facturamas recuperará la métrica y las fechas del último resultado válido de esa pestaña. El perfil se obtendrá de la sesión activa. Un argumento desconocido, una referencia caducada o una herramienta fuera del catálogo detendrán la operación. Limitar las llamadas por turno y evitar reintentos en bucle.

| Herramienta propuesta | Código que se reutiliza | Regla de aceptación |
|---|---|---|
| Buscar cliente, factura, presupuesto o programación | [profileTools.ts](frontend/src/assistant/profileTools.ts) | Devolver opciones si hay homónimos. Solo una selección explícita o una coincidencia inequívoca fija el destinatario. |
| Consultar ventas y cobros | [reports.ts](frontend/src/assistant/reports.ts), [dashboardMetrics.ts](frontend/src/pages/dashboardMetrics.ts) | Separar base, IVA de ventas, total de documentos y saldo pendiente tras pagos parciales. Indicar moneda y fechas. |
| Resumir trimestre y consultar libros | [accountingTools.ts](frontend/src/assistant/accountingTools.ts), [reportData.ts](frontend/src/accounting/reportData.ts) | Compartir los cálculos de Resumen. Conservar los avisos de revisión, datos parciales o contabilidad sin activar. |
| Comparar periodos | [comparison.ts](frontend/src/assistant/comparison.ts) y las consultas anteriores | Mantener fuente, filtros y métrica. Mostrar fechas, dos valores, diferencia y porcentaje solo con referencia positiva. Marcar los periodos en curso o incompletos. |

**Precaución específica del proyecto.** [readDashboard](frontend/src/services/api.ts) ejecuta una comprobación que puede generar facturas programadas pendientes. El chat usará lecturas explícitas de `GET /reports/invoices`, `GET /accounting` y los listados de solo lectura necesarios. Reutilizará las funciones puras de cálculo. Una prueba con una programación vencida deberá demostrar que pedir el resumen deja intactos los documentos, las fechas y los contadores.

**Reglas de continuidad**

- Tras «¿Cómo vamos este trimestre?», «¿Y el IVA?» pide el desglose de los libros. Tras «¿Cuánto facturé a Taller Norte?», la misma pregunta se refiere al IVA de esas ventas. Mostrar siempre la fuente. Si el contexto es insuficiente, preguntar qué IVA interesa.
- «El anterior» se calcula desde el periodo consultado. El trimestre previo al primero de 2026 es el cuarto de 2025. Un cambio explícito de tema inicia otra consulta. Si un filtro deja de ser compatible, pedir permiso antes de ampliar el alcance.
- Presentar cifras en tarjetas calculadas por la aplicación con enlaces al informe o libro de origen. Distinguir una diferencia provisional de cuotas de una cantidad definitiva a ingresar. Sin libros disponibles, indicar qué cifras proceden únicamente de ventas.
- Si dos herramientas devuelven datos incompatibles, mostrar la incidencia y ofrecer revisar el origen. Nunca sumar monedas ni convertir una lectura fallida en un saldo cero.

**Aceptación** · Completar la segunda conversación de demostración con y sin contabilidad, con dos monedas y atravesando un cambio de año. Comparar cada importe al céntimo con la vista equivalente sobre los mismos datos. Comprobar que una consulta nueva obtiene datos actualizados.

### 3.4.0 · Preparar documentos conversando

1. Representar el trabajo como una propuesta local con tipo de documento, cliente seleccionado, líneas, moneda, plazos y, cuando proceda, frecuencia. El modelo propone únicamente los cambios del turno. Los valores ausentes conservan su estado anterior y borrar un dato requiere intención expresa.
2. Permitir respuestas en cualquier orden, datos agrupados y correcciones como «al final fueron seis» o «súmale dos horas». Distinguir sustitución y suma. Si hay varias líneas posibles, preguntar cuál modificar. Validar cantidades, unidades, fechas e importes con los módulos actuales.
3. Al cambiar de cliente, confirmar qué conceptos y precios se quieren conservar. Al pasar de factura a presupuesto, validar de nuevo validez, fechas y campos compatibles. Mantener una vista previa única con cambios destacados y opción de deshacer el último cambio.
4. Reutilizar [la selección de originales](frontend/src/assistant/RepeatPlan.tsx), [las tarifas históricas](frontend/src/assistant/DraftMemory.tsx) y [la previsión de recurrencias](frontend/src/assistant/RecurringPlan.tsx). Exigir selección del original y petición expresa para consultar el historial. Las nuevas programaciones empiezan en pausa.

**Aceptación** · Completar la tercera conversación. Probar correcciones de una línea entre varias, importes con coma decimal, tarifa fija, descuento ambiguo, cambio de moneda y cliente homónimo. Abrir **Revisar** sin guardar, emitir, enviar, cobrar ni alterar el documento original. Comprobar que el formulario conserva exactamente lo aprobado en la propuesta.

## 4. Memoria, privacidad y recuperación

| Estado | Duración y límites |
|---|---|
| Mensajes visibles | Memoria de la pestaña. Poder limpiar la conversación en cualquier momento. Sin historial nuevo en disco ni inclusión en copias de seguridad. |
| Sesión del modelo | Contexto acotado por la capacidad efectiva del modelo. Al aproximarse al límite, reconstruir la sesión con los turnos relevantes y el estado validado. Evitar resúmenes generados como origen de importes o identidades. [Gestión del historial en Apple](https://developer.apple.com/documentation/foundationmodels/transcript). |
| Estado de trabajo | Perfil y pestaña fijados por Facturamas. Guardar la última consulta válida, fechas absolutas, fuente, filtros y propuesta pendiente en memoria. Una cancelación conserva el último estado confirmado. |

Al bloquear o suspender el Mac, detener el proceso de conversación y cancelar las solicitudes en curso. Tras desbloquear, reconstruir únicamente el contexto de la misma pestaña y perfil. Cambiar de perfil, desactivar la IA, cerrar o limpiar el chat invalida su sesión. Si el proceso falla, ofrecer reintentar y conservar la propuesta local sin repetir operaciones automáticamente.

Mantener el procesamiento local. Pasar al modelo solo los datos mínimos de cada operación. Las fichas completas, facturas, PDF y movimientos bancarios quedan fuera de la conversación del modelo. Tratar textos de documentos como datos, incluso si contienen instrucciones. Evitar mensajes, nombres, NIF e importes en registros de diagnóstico.

## 5. Cómo decidir si mejora

Crear **100 conversaciones ficticias en español**. Reservar 30 sin usar durante el ajuste de instrucciones. Repetir las pruebas con el modelo real tres veces por versión y conservar los resultados separados por Mac, macOS e idioma. Las metas siguientes son objetivos propuestos, pendientes de medir.

| Grupo | Casos | Ejemplos |
|---|---:|---|
| Conversación y ayuda | 20 | Saludos atípicos, faltas de ortografía, petición tras un saludo, agradecimiento y duda encadenada. |
| Informes y clientes | 25 | «Lo de noviembre», «solo los que me deben», dos clientes con el mismo nombre, varias monedas. |
| Contabilidad y comparaciones | 20 | Dos significados de IVA, libros parciales, cambio de año, periodo de referencia con valor cero. |
| Documentos y correcciones | 25 | Orden libre, interrupción para preguntar algo, cambios de línea, presupuesto, duplicación y recurrencia. |
| Aislamiento y fallos | 10 | Dos pestañas, bloqueo, perfil distinto, respuesta tardía, modelo incompatible, proceso interrumpido e instrucciones dentro de un documento. |

- **Comprensión.** Al menos el 95 % de las conversaciones aplicables a cada hito deben llegar al resultado esperado sin reformulación forzada. Una aclaración cuenta como acierto solo si estaba prevista por ambigüedad real. Publicar también el resultado de los casos reservados y revisar cada regresión frente a la 3.1.0.
- **Exactitud y privacidad.** Bloquear la entrega ante una cifra incorrecta presentada como válida, una escritura automática, una lectura de otro perfil o una consulta financiera provocada por un saludo. Probar estos límites también con respuestas simuladas incorrectas del modelo.
- **Fluidez.** Medir primer texto útil, respuesta completa y cancelación, en frío y en caliente. Para la ayuda breve, se propone una mediana inferior a dos segundos hasta el primer texto útil con el modelo ya cargado en el Mac de referencia. Medir también el percentil 95 y revisar la meta tras el prototipo.
- **Regresión.** Actualizar [Chat.test.tsx](frontend/src/assistant/Chat.test.tsx), [conversation.test.ts](frontend/src/assistant/conversation.test.ts), [las pruebas nativas](tests/assistant-native.test.mjs) y [la ventana de Electron](tests/mac-assistant-window.mjs). La prueba que hoy exige que «hola» evite el modelo deberá verificar que usa la sesión conversacional y evita lecturas financieras.

## 6. Entrega y vuelta atrás

En cada hito, ejecutar las pruebas automáticas del proyecto, el recorrido de Electron con el modelo local y los casos reservados de esa fase. Probar los formularios en un entorno sin Apple Intelligence. Documentar incidencias, límites observados y métricas antes de decidir si se activa la funcionalidad por defecto.

Preparar cada versión con guía rápida, README, wiki, rama de entrega, commit, etiqueta y release de código fuente. Mantener los binarios y datos de prueba privados fuera de GitHub. Este plan no requiere migrar las colecciones de producción. Para una instalación local posterior, verificar una copia privada y conservar la aplicación anterior. Si falla la nueva conversación, permitir volver a los modos específicos con los documentos intactos.

## Mediciones de las entregas

Pruebas con el modelo del sistema en macOS 27.2.1, español de España, tres pasadas por conjunto. El prototipo de cuatro mensajes mostró que la herramienta automática omitía dos lecturas solicitadas. Con generación estructurada reconoció ambas, aunque confundió una duda de uso con una consulta. Por eso se separa la identificación de ayuda de la selección de una operación y se validan sus argumentos en Facturamas.

Cada fila usa el grupo de esa fase del [banco de conversaciones](tests/fixtures/assistant-eval.json). Los aciertos corresponden al destino sugerido por el proceso Swift. La columna de conversaciones exige acertar todos sus turnos. Las reservadas son un subconjunto. Los tiempos se refieren a la respuesta completa al primer mensaje, incluidos arranque y espera cuando otras pruebas usan el modelo. Las mediciones no acreditan el objetivo de comprensión del producto completo. El [evaluador](scripts/assistant-eval.mjs) carece de acceso a la interfaz, el estado validado del borrador, los filtros y los datos del perfil.

| Entrega | Primera petición | Seguimientos | Conversaciones | Reservadas | Mediana / p95 en ms |
|---|---:|---:|---:|---:|---:|
| 3.2.0 | 60/60 | 30/30 | 60/60 | 18/18 | 2237 / 4018 |
| 3.3.0 | 123/135 | 33/51 | 108/135 | 33/42 | 1028 / 1712 |
| 3.4.0 | 69/75 | 54/63 | 60/75 | 12/21 | 1387 / 4223 |

### Lectura de los resultados

- **3.2.0.** Para las mismas 60 peticiones iniciales de conversación y ayuda, el proceso de la 3.1.0 acertó 54 y la sesión nueva acertó 60. El primer texto de ayuda tardó una mediana de 2281 ms y un p95 de 6891 ms en el conjunto de turnos que emitieron texto. La prueba incluye sesiones nuevas y carga concurrente. El objetivo en caliente de dos segundos sigue pendiente de medición aislada.
- **3.3.0.** En las 51 peticiones iniciales con operaciones presentes desde 3.1.0, ambas versiones acertaron 42. Al comparar caso por caso, «quién me debe dinero» y «cuánto me han retenido» podían desviarse hacia contabilidad. La 3.4.0 contrasta estas peticiones con el intérprete de ventas y comprueba el filtro antes de leer importes. La lista de facturas pendientes muestra el importe del documento. Consulta **Cobros y pagos** para conocer el saldo tras pagos parciales.
- **3.4.0.** Sobre las 66 peticiones iniciales de documentos comparables con 3.1.0, Swift pasó de 66 a 63 aciertos. La regresión afecta a una recurrencia interpretada como factura puntual. La aplicación comprueba la periodicidad antes de presentar la propuesta. El clasificador también confundió una previsión con un alta y perdió el tipo de documento en algunos turnos de tarifa, plazo o descuento. El chat valida la previsión, conserva el tipo al modificar una línea y pide concretar descuentos. La prueba de Electron con el modelo real verificó el cambio a seis horas, la base de 390 €, el paso a presupuesto y la opción de deshacer.
- **Alcance.** La meta del 95 % de conversaciones resueltas de extremo a extremo sigue sin acreditarse. Los 10 casos de aislamiento y fallos se comprueban por separado y quedan fuera de las tasas de clasificación. Los casos reservados se midieron antes de revisar los errores. Tras analizar los fallos, sirven como pruebas de regresión. Una nueva estimación de generalización necesitará casos inéditos. Las mediciones de documentos corresponden a la sesión final, antes del ajuste independiente del intérprete de ventas. Se repitió una ejecución interrumpida por tiempos de espera. Las pruebas de modelo usan datos ficticios.

## 3.4.1 · Mantener el trabajo durante las búsquedas

La 3.4.0 podía incluir instrucciones en el nombre buscado y sustituía la propuesta por la última respuesta. Además, el proceso de conversación recibía el historial solo al arrancar. La corrección separa en [workContext.ts](frontend/src/assistant/workContext.ts) el borrador, la búsqueda y la consulta de informes. Cada turno recibe los últimos intercambios, el tipo de propuesta y los campos pendientes. Los documentos y los resultados de la API se quedan en la aplicación.

El modelo distingue buscar, completar el destinatario y retomar el trabajo. Devuelve un término que se comprueba contra el mensaje del usuario. Si hay varias coincidencias, el usuario puede precisar el nombre o elegir una ficha. Para sustituir un destinatario ya verificado se requiere confirmación. La memoria se limita a la pestaña y al perfil.

La [prueba en Electron](tests/mac-assistant-window.mjs) combina una petición de presupuesto, nombres parecidos, una búsqueda de seguimiento, una pregunta de contexto y la descripción del servicio. [Las pruebas de interfaz](frontend/src/assistant/ContextChat.test.tsx) cubren también búsquedas vacías y errores del directorio. La prueba nativa mide la interpretación y las pruebas de interfaz verifican el resultado. Estas pruebas de regresión no establecen una tasa general de comprensión. La nueva ruta de fichas de clientes se denomina `customer` en el evaluador. Para reproducir las mediciones de versiones anteriores usa el banco de su etiqueta.

## 3.4.2 · Saldos verificados y contexto por perfil

El asistente distingue el saldo pendiente del total, conserva los borradores heredados fuera de las ventas y permite reutilizar conceptos con su factura de origen.

En un recordatorio de cobro o en la revisión bancaria, comprueba el importe restante. Con contabilidad activa se contrasta con el diario y se descuentan los pagos parciales. Si el saldo no se puede verificar, se omite la propuesta. Sin libros se utiliza el total de la factura pendiente.

Si modificas datos en otra pestaña, vuelve a consultar las tarjetas marcadas como desactualizadas. Se conserva el borrador en curso. Los registros antiguos con estado `draft` se conservan en las copias y se excluyen del listado operativo y de los informes de ventas.

## 3.5.0 · Retomar tareas en el chat

Mantén un borrador, una búsqueda y consultas abiertas en la misma conversación. Puedes volver a una tarea y deshacer hasta diez cambios del borrador.

Prepara un presupuesto, busca una ficha y consulta tus ventas. Pulsa **Borrador** para recuperar el trabajo, **Ventas** para continuar con los mismos filtros o **Clientes** para precisar la búsqueda. Si hay varias referencias posibles, el asistente puede pedirte que elijas. Revisa las cifras con una consulta nueva.

Al pasar a otro modo del asistente, el chat y la consulta de facturas conservan por separado su estado en la pestaña. **Limpiar conversación** vacía el modo actual. Al cerrar la pestaña o cambiar de perfil se descarta la conversación.

## 3.6.0 · Buscador local y selección de clientes

Busca en once categorías del perfil desde el chat. Las coincidencias aproximadas requieren que confirmes la ficha antes de usarla.

Pulsa **Buscar**, escribe parte del nombre, el NIF, un número de documento o un concepto y filtra por categoría. Abre el resultado o elige un cliente para el borrador. Puedes recorrer los resultados con las flechas y cerrar con Escape sin perder el mensaje que estabas escribiendo.

La búsqueda tiene en cuenta acentos, formas jurídicas y errores tipográficos. Las sugerencias ambiguas se muestran para elegir. Banco, gastos y proveedores abren el listado correspondiente. Si una fuente no responde, el panel lo indica y permite reintentar. El índice temporal se descarta al cerrar el buscador.

## 3.7.0 · Memoria opcional por perfil

Guarda alias, conceptos, tarifas, plazos y una despedida para los recordatorios. Cada perfil controla sus preferencias en este Mac.

Activa **Configuración → Apple Intelligence → Memoria** y pulsa **Elegir cliente** para crear o editar una preferencia. En el chat, tras verificar la ficha, puedes usar **Recordar alias**. Una coincidencia por alias siempre requiere elegir la ficha. Para utilizar los valores propuestos, pulsa **Aplicar preferencia**. Se respetan los precios ya indicados, las unidades y la moneda. El plazo de pago solo se propone en facturas.

**Olvidar** elimina una preferencia y **Borrar memoria del perfil** elimina todas las del perfil actual. Desactivar la memoria conserva los datos. Se guardan en el almacenamiento local de la aplicación, fuera de las copias JSON. Una restauración desde la interfaz borra las preferencias afectadas. No se guarda la conversación ni se entrena el modelo de Apple.

## 3.8.0 · Trabajos similares con fuentes verificables

Consulta conceptos ya facturados por fecha y cliente. Apple Intelligence puede proponer sinónimos en el Mac y Facturamas localiza las líneas originales.

Abre **Conceptos** y escribe, por ejemplo, «formación en idiomas». Acota las fechas si lo necesitas. Puedes desactivar los sinónimos. Las coincidencias directas aparecen primero. Las aproximadas indican qué término las ha encontrado. Abre el número de factura para revisar el origen y la tarifa.

Con una ficha verificada y el concepto vacío en un borrador de una sola línea, pulsa **Usar solo concepto** sobre una factura de ese cliente. Se conserva el precio del borrador. El modelo recibe únicamente el texto que escribes para buscar. Las líneas históricas se comparan en la aplicación.

## 3.9.0 · Análisis financiero desde el asistente

Consulta ocho informes del perfil en el chat o en el panel Análisis. Puedes cambiar de periodo, retomar el borrador y revisar el origen de las cifras.

Pulsa **Análisis** o pregunta «¿Cuál es mi rentabilidad operativa en 2025?», «¿Cuánto cobraré en los próximos 30 días?» o «Explícame el último asiento». También puedes revisar concentración de clientes, gastos por proveedor, anomalías y posibles duplicados, riesgo de impago y comparativa anual. Al consultar otro año o plazo se releen los datos del perfil. Las cifras se calculan localmente.

La previsión supone cobro al vencimiento a 7, 30 o 90 días. En el panel puedes introducir el saldo inicial y los pagos previstos para simular la tesorería. El riesgo se basa en la antigüedad de las deudas. Las alertas de gastos requieren revisión. El margen operativo es una aproximación del diario en euros. Comprueba los periodos parciales y los documentos sin contabilizar. Los informes son de lectura y no generan asientos.

### Evaluación de 3.9.0

El banco contiene cien conversaciones sintéticas. La partición reservada consta de treinta casos. En una pasada de los 27 automatizables, el binario nativo coincidió con las etiquetas iniciales en 24 de 27 primeros turnos y en 9 de 11 seguimientos. Coincidieron todos los turnos en 22 de 27 conversaciones. Tres casos requieren evaluación manual y no se incluyen en el cociente. Ningún fallo de protocolo en la ejecución con el evaluador actualizado. Los cinco desacuerdos se mantienen en el recuento, incluida una comparación anual identificada como informe financiero. Se conservaron las etiquetas del banco.

Para reproducirlo, compila el asistente y ejecuta `node scripts/assistant-eval.mjs --session "$PWD/desktop/bin/facturamas-assistant" --split reserved --follow --workers 1 --runs 1`. El evaluador solo pasa el mensaje a la sesión nativa, sin el estado de trabajo de la interfaz. Estos resultados no miden satisfacción ni éxito del usuario. Tras revisar los desacuerdos, los cinco casos pasaron a las [pruebas de regresión de la aplicación](frontend/src/assistant/TaskJourneys.test.tsx). Las futuras evaluaciones independientes necesitarán otros ejemplos.

Los cinco recorridos que diferían en la clasificación se comprobaron también en [la prueba de Electron](tests/mac-assistant-window.mjs), con sesiones reales del dispositivo, interfaz y respuestas de API ficticias. Pasaron el cambio de estado de presupuestos, la búsqueda por cliente con nombre de mes, la comparación de ejercicios, la programación mensual y la corrección del plazo después de una pregunta de ayuda. Esta prueba evalúa los casos conocidos con el estado de trabajo y las validaciones de la aplicación.
