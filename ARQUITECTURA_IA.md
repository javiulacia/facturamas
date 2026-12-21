# Apple Intelligence y memoria local en Facturamas

Auditoría de 3.4.1 y evolución de las entregas para macOS. [Guía de uso](GUIA_RAPIDA.md#reutilizar-tarifas-y-conceptos) · [Mediciones anteriores](PLAN_ASISTENTE.md#mediciones-de-las-entregas) · [Compilación y pruebas](desktop/README.md#conversación-local-desde-320)

## Decisión técnica

Facturamas mantiene el trabajo verificado en cada pestaña. Apple Intelligence interpreta lo que pide el usuario y genera texto o campos candidatos. La aplicación decide qué puede consultar, valida los resultados y calcula los importes. La API local de Go y MongoDB conserva los documentos de cada perfil.

El ejecutable usa [SystemLanguageModel.default de Apple](https://developer.apple.com/documentation/FoundationModels/SystemLanguageModel?language=_8), el modelo del dispositivo. El proyecto no envía las consultas a un proveedor remoto ni dispone de una operación para reentrenar este modelo al guardar una factura. Apple ha [confirmado el fin del soporte para adaptadores personalizados desde la versión 27](https://developer.apple.com/forums/thread/829108). En el SDK de macOS 27.3, la interfaz pública de Foundation Models marca `SystemLanguageModel.Adapter` como obsoleto desde 27.0 tras su retirada gradual en 26.4.

La vía recomendada es recuperar hechos actuales del perfil y recordar decisiones confirmadas. Permite corregir una tarifa, olvidar un alias y comprobar el origen de una sugerencia. El modelo base de Apple ya viene entrenado. Las preferencias y el historial proceden del perfil local.

## Qué viaja en un turno

1. [App](frontend/src/App.tsx), [Configuración](frontend/src/assistant/AssistantSettings.tsx) y [model.ts](frontend/src/assistant/model.ts) consultan la disponibilidad y la preferencia del perfil. El estado del sistema se comprueba incluso antes de activar la función. La activación es opcional. Swift comprueba macOS 26 o posterior, disponibilidad del modelo y español de España. El resto de la aplicación funciona sin el modelo.
2. [Queries](frontend/src/assistant/Queries.tsx) mantiene hasta 20 intercambios visibles y un estado de trabajo separado. [workContext.ts](frontend/src/assistant/workContext.ts) proyecta el tipo de propuesta, campos pendientes, selección de cliente y resultado general de búsqueda. Conserva localmente la propuesta, hasta diez cambios para deshacer y referencias para continuar consultas.
3. [native.ts](frontend/src/assistant/native.ts) prepara el mensaje y valida la respuesta. [preload.cjs](desktop/preload.cjs) y [assistant.mjs](desktop/mac/assistant.mjs) aíslan la ventana y el perfil. El identificador de perfil sirve en Electron para separar peticiones. El proceso Swift recibe el turno por entrada estándar, sin credenciales de MongoDB ni de la API local.
4. [Conversation.swift](desktop/native/Conversation.swift) gestiona la sesión y las respuestas parciales. [ConversationRouting.swift](desktop/native/ConversationRouting.swift) clasifica la intención. [CustomerSearch.swift](desktop/native/CustomerSearch.swift) extrae el término literal o indica que se retome la búsqueda. [conversation.ts](frontend/src/assistant/conversation.ts) verifica cada operación. Una respuesta conversacional o una recapitulación no autoriza a leer datos. Una corrección explícita del borrador se puede validar en memoria.
5. [profileReader.ts](frontend/src/assistant/profileReader.ts) concentra las lecturas de clientes, facturas, presupuestos, programaciones, informes y diario. Exige perfil explícito, envía `X-Profile-Id`, comprueba cancelación y rechaza listados o informes con filas de otro perfil antes de filtrar. El diario carece de perfil por fila y depende del alcance de la API. Se usan GET directos para evitar que la consulta genere facturas vencidas. La descarga de un ZIP requiere un clic y usa el perfil que originó el informe.
6. La interfaz presenta resultados verificables y ofrece abrir el formulario. La revisión, numeración, impuestos, emisión y registro contable siguen en la aplicación. La conversación carece de una herramienta de escritura.

### Cuánto recuerda

- El puente acepta como máximo cuatro pares recientes y 4.000 unidades UTF-16 de historial. Al reconstruir una sesión, Swift conserva pares completos empezando por el último hasta 2.000 unidades. Si el último par excede el presupuesto puede quedar fuera todo el historial. El texto generado se renueva tras seis respuestas de conversación o al cambiar el historial. Si se agota el contexto se reintenta con un límite de 1.000 unidades y después sin historial.
- El usuario puede incluir datos personales en su propio mensaje. Los resultados de consultas se sustituyen por resúmenes de la operación. Las fichas, las líneas de facturas, los importes de informes y el NIF elegido no se copian al historial del modelo. El justificante y la descripción que el usuario decide procesar tienen canales independientes.
- Una búsqueda conserva el borrador. Una consulta nueva puede reemplazar la referencia de lectura previa. La pestaña mantiene el trabajo mientras siga montada. Cambiar de perfil o moneda, limpiar la conversación o cerrar la pestaña puede descartar ese estado. El bloqueo termina los procesos nativos. La ventana oculta puede conservar estado en memoria hasta su desmontaje.
- El cierre, la recarga completa y la caída del proceso de interfaz cancelan tanto la sesión como las tareas puntuales. Un fallo transitorio al volver a enfocar conserva el chat previamente disponible del mismo perfil y ofrece reintentar. Una respuesta explícita de incompatibilidad desactiva la función.

## Entidades y responsables

Los tipos generales pertenecen a [Facturamas](frontend/src/types/index.ts) y [Contabilidad](frontend/src/accounting/model.ts). El [dominio del asistente](frontend/src/assistant/domain) contiene las proyecciones y reglas específicas de la interacción. ESLint restringe sus dependencias a módulos del dominio, tipos, utilidades puras y Zod. React, IPC, red y persistencia quedan fuera.

| Dominio | Entidades y decisiones | Implementación |
| --- | --- | --- |
| Conversación | `Work` guarda la tarea de esta pestaña. `Exchange` limita la historia, `TaskContext` contiene indicadores y `Reply` distingue texto, consulta, propuesta, cambio de cliente y deshacer. La sesión y las funciones de interfaz se pasan aparte. | [conversation](frontend/src/assistant/domain/conversation.ts), [lookup](frontend/src/assistant/domain/lookup.ts) |
| Clientes | Ficha actual, NIF elegido, nombre declarado y cliente histórico son datos distintos. Una coincidencia parcial sirve para buscar. Los homónimos requieren elección y un cambio de identidad exige revisar qué conservar. | [customers](frontend/src/assistant/domain/customers.ts), [customerTool](frontend/src/assistant/customerTool.ts), [profileTools](frontend/src/assistant/profileTools.ts) |
| Documentos y recurrencias | `Proposal`, `AssistantDraft`, `DraftLine` y `ScheduleRule` separan el documento propuesto, la unidad de cobro, la moneda y el calendario. Los campos locales de identidad y repetición no se aceptan como salida del modelo. | [documents](frontend/src/assistant/domain/documents.ts), [recurrence](frontend/src/assistant/domain/recurrence.ts), [formulario](frontend/src/components/DocumentAssistant.tsx) |
| Historial | Sugerencia, campos vacíos, número de documentos distintos y factura de origen. Se calcula por petición y se descarta al cambiar el borrador. | [history](frontend/src/assistant/domain/history.ts), [DraftMemory](frontend/src/assistant/DraftMemory.tsx) |
| Ventas | `Intent` expresa filtros. `ReportAnswer` incorpora periodo resuelto por Facturamas, perfil, métrica y resultados. La base, el IVA de ventas, la retención y el total se presentan por moneda. | [sales](frontend/src/assistant/domain/sales.ts), [informes](frontend/src/assistant/reports.ts), [servicio Go](backend/internal/services/invoice_report.go) |
| Contabilidad | `QuarterContext` guarda periodo, moneda y métrica. Los libros y las fuentes del perfil permiten consultar resultado, IVA, gastos y saldos. El IVA de ventas y el del libro tienen distintos alcances. | [quarterTools](frontend/src/assistant/quarterTools.ts), [accountingTools](frontend/src/assistant/accountingTools.ts), [fuentes](backend/internal/services/accounting_sources.go) |
| Gastos | `ExpenseSuggestion` admite campos revisables del justificante. Los identificadores internos del registro y los permisos de archivo quedan fuera del esquema. | [expenses](frontend/src/assistant/domain/expenses.ts), [ExpenseScanner](frontend/src/assistant/ExpenseScanner.tsx) |
| Redacción | La propuesta de texto se valida por tipo de tarea. Se contrastan las cifras de la descripción y se comprueba la frase de cortesía. | [writing](frontend/src/assistant/domain/writing.ts), [Writing](frontend/src/assistant/Writing.tsx) |

## Inventario de funciones

[Assistant.swift](desktop/native/Assistant.swift) distingue el proceso de conversación de las tareas puntuales. [AssistantModel.swift](desktop/native/AssistantModel.swift) reúne los límites, la comprobación de disponibilidad y la extracción guiada. [OneShotChat.swift](desktop/native/OneShotChat.swift) conserva las operaciones puntuales `chat` y `route` por compatibilidad. El chat interactivo usa `--session`.

| Función | Qué interpreta el modelo local | Qué controla Facturamas |
| --- | --- | --- |
| Ayuda, búsqueda y seguimiento | Mensaje, intercambios recientes e indicadores. Puede clasificar, sugerir un término, pedir aclaración o redactar una respuesta. | [Chat](frontend/src/assistant/Assistant.tsx), búsqueda por nombre, NIF o correo, comprobación del literal, ficha única y selección. No hay acceso directo a MongoDB desde Swift. |
| Factura, presupuesto y programación | [Draft.swift](desktop/native/Draft.swift) extrae el borrador o una corrección del mensaje actual. | [draftTurns](frontend/src/assistant/draftTurns.ts), [editProposal](frontend/src/assistant/editProposal.ts) y [schedule](frontend/src/assistant/schedule.ts) verifican cantidades, cambios, moneda y recurrencia. La programación propuesta empieza en pausa. |
| Ventas, filtros y comparaciones | [Query.swift](desktop/native/Query.swift) y [QueryPeriod.swift](desktop/native/QueryPeriod.swift) ayudan a interpretar una solicitud cuando hace falta. | [Comparaciones](frontend/src/assistant/salesCompare.ts), [años](frontend/src/assistant/CompareYears.tsx) e [informe](frontend/src/assistant/SalesAnswer.tsx) aplican filtros, contrastan importes y permiten revisar los documentos. |
| Repetición y previsión | El chat puede proponer el destino de la petición. | [repeatInvoice](frontend/src/assistant/repeatInvoice.ts) contrasta cliente, emisor y cifras. [RecurringPlan](frontend/src/assistant/RecurringPlan.tsx) proyecta fechas sin emitir. |
| Trimestres, libros y banco | La conversación puede identificar el área o el tipo de consulta. | [Clasificación contable](frontend/src/assistant/accountingToolsQuery.ts), [métricas](frontend/src/pages/dashboardMetrics.ts) y [conciliación](frontend/src/assistant/bankAnalysis.ts) usan reglas y cálculos locales. La revisión bancaria funciona sin IA. |
| Descripciones y recordatorios | [Writing.swift](desktop/native/Writing.swift) recibe la descripción elegida o la palabra «Cortesía». | [Writing.tsx](frontend/src/assistant/Writing.tsx) valida cifras e incorpora localmente nombre, número, vencimiento e importe. El usuario aplica o copia el texto. |
| Digitalización | [Expense.swift](desktop/native/Expense.swift) usa PDFKit y Vision. El modelo recibe texto extraído, limitado a 4.000 caracteres, del justificante escogido. | Se admiten PDF de hasta tres páginas, JPEG o PNG, con límite de 6 MiB. Se contrastan valores y el usuario revisa el gasto antes de guardarlo. |
| Siri y Atajos | Las cuatro acciones de [App Intents](desktop/native/intents/FacturamasIntents.swift) abren destinos fijos. | [assistant-links](desktop/mac/assistant-links.mjs) comprueba el destino. Abrir la vista no ejecuta consultas ni expone registros a Spotlight. |

## Sugerencias basadas en el historial

Al pulsar **Consultar historial**, la aplicación lee una proyección de las líneas facturadas del perfil. Si ya hay ficha elegida se usa su NIF, incluso con una razón social anterior. Sin ficha, un nombre propuesto requiere coincidencia exacta. Solo se admite búsqueda parcial introducida manualmente. Se excluyen identidades ambiguas y monedas o unidades incompatibles.

Las líneas compatibles de facturas que la API devuelve como emitidas o cobradas se agrupan por concepto y campos propuestos. Cada factura cuenta una vez por opción aunque repita la línea. Se muestran hasta tres opciones por frecuencia y después por fecha, con la última fuente. Cuando hay precios distintos se presentan como opciones separadas si falta la tarifa. Un importe explícito, incluso cero, se respeta. Los impuestos, las horas y los plazos históricos no se copian.

**Ejemplo de prueba** · Un presupuesto de 2.400 € para Brisa necesita concepto. El usuario precisa la razón social entre dos fichas, pide el historial y elige «Mantenimiento anual». La factura histórica era de 100 €. El borrador conserva los 2.400 € y la ficha actual. **Deshacer último cambio** retira el concepto. El modelo solo recibe el estado de la propuesta y un resumen de la operación.

## Propuesta original de la auditoría por perfil

| Objetivo | Diseño y control de aceptación |
| --- | --- |
| 1. Recordar una corrección confirmada | Ofrecer «Recordar este alias en este perfil» después de elegir una ficha. Guardar solo la clave del perfil, alias normalizado, identificador estable de cliente, fecha de confirmación y versión de esquema. Revalidar la ficha y su identidad al usarla. Ante colisión, baja o cambio de NIF, pedir elección. Un alias sirve para sugerir, nunca para emitir. |
| 2. Recuperar hechos vigentes | Sustituir la descarga local del listado completo por una proyección de Go de solo lectura con cliente, unidad, moneda, concepto, tarifa y referencia de origen. Resolver «lo habitual» con ejemplos fechados. Para «ese trimestre» o «lo pendiente» conservar fuente, fecha y filtros y volver a consultar antes de presentar cifras actualizadas. |
| 3. Mejorar la comprensión sin memorizar documentos | Usar ejemplos de intención corregida y aceptada dentro del perfil, con entidades sustituidas por marcadores. Primero recuperar por dominio y tarea. Evaluar luego búsqueda semántica local de conceptos si mejora la recuperación. Tratar conceptos y descripciones como datos sin autoridad para dar instrucciones. Una pregunta ambigua requiere aclaración. |
| 4. Dar control al usuario | Memoria duradera desactivada de inicio. Permitir inspeccionar, corregir, olvidar y borrar por perfil, caducar entradas y purgarlas tras restauración o eliminación. Definir explícitamente acceso, ubicación local y exclusión de exportaciones, iCloud y sincronización. No conservar chats completos, OCR, cuentas bancarias ni respuestas rechazadas. |
| 5. Evaluar antes de ampliar | Separar casos de desarrollo y reservados por cliente y fecha. Medir tarea completada de extremo a extremo, identidad correcta, campos conservados, fuente y periodo correctos, aclaraciones, latencia y errores. Exigir cero cruces de perfil, cambios de importe sin instrucción y escrituras automáticas en las pruebas. Solo estudiar un clasificador local independiente si supera la recuperación simple con ejemplos confirmados suficientes. |

La propuesta sigue la separación entre [sesiones y herramientas descrita por Apple](https://developer.apple.com/documentation/foundationmodels) y datos controlados por la aplicación. En este proyecto las herramientas las ejecuta TypeScript tras validar la intención. No se han registrado herramientas Swift con permisos de acceso a la base, entrenado un clasificador ni creado un almacén persistente de conversaciones.

## Riesgos detectados en 3.4.1 y verificación

- La clasificación sigue dependiendo de varias inferencias y comprobaciones lingüísticas. La transcripción acotada puede perder referencias. Una búsqueda de ventas por texto puede agrupar varias fichas, aunque la selección de destinatario requiera una identidad concreta.
- [invoice.go](backend/internal/services/invoice.go) convierte estados distintos de cobrada en emitida. [Contabilidad](backend/internal/services/accounting_sources.go) excluye registros `draft`. Conviene probar datos heredados antes de usar estados históricos como etiquetas de aprendizaje. Desde 3.4.2 se conserva el estado original de los borradores y se filtran en la lectura operativa.
- Los informes son instantáneas. Varias lecturas del diario y de ventas no comparten una revisión transaccional. Desde 3.4.2 los recordatorios y el banco consultan el saldo mediante `receivables.ts` y la conversación invalida tarjetas tras cambios del perfil.
- Verificar con [pruebas del historial](frontend/src/assistant/DraftMemory.test.tsx), [continuidad](frontend/src/assistant/ContextChat.test.tsx), [aislamiento](frontend/src/assistant/profileReader.test.ts), [ciclo de vida IPC](tests/assistant.test.mjs) y [Electron](tests/mac-assistant-window.mjs). Esta última prueba intercepta las solicitudes en una partición temporal con datos ficticios. El [banco de 100 conversaciones](tests/fixtures/assistant-eval.json) y el [evaluador](scripts/assistant-eval.mjs) miden clasificación y latencia. Un acierto de clasificación por sí solo no acredita una conversación resuelta.

## Entregas y alcance verificado

### 3.4.2 · Saldos verificados y contexto por perfil

El asistente distingue el saldo pendiente del total, conserva los borradores heredados fuera de las ventas y permite reutilizar conceptos con su factura de origen.

### 3.5.0 · Retomar tareas en el chat

Mantén un borrador, una búsqueda y consultas abiertas en la misma conversación. Puedes volver a una tarea y deshacer hasta diez cambios del borrador.

### 3.6.0 · Buscador local y selección de clientes

Busca en once categorías del perfil desde el chat. Las coincidencias aproximadas requieren que confirmes la ficha antes de usarla.

### 3.7.0 · Memoria opcional por perfil

Guarda alias, conceptos, tarifas, plazos y una despedida para los recordatorios. Cada perfil controla sus preferencias en este Mac.

[Preferencias](frontend/src/assistant/preferences.ts) utiliza una clave local por perfil y versión de esquema. El almacenamiento de Electron es local y no añade cifrado propio. Evita introducir secretos. Se limita a cien fichas por perfil y se valida cada lectura. La coincidencia de alias tiene menor prioridad que el nombre y exige elegir. Al aceptar un concepto se releen las fichas y se comprueba la identidad antes de completar campos vacíos. Cada corrección guardada es explícita. Los plazos no se aplican a presupuestos. No se almacenan ejemplos de conversación ni se ajustan pesos del modelo.

El [lector de historial](frontend/src/assistant/historyReader.ts) comprueba el perfil y el esquema mínimo de [Go](backend/internal/services/invoice_history.go). El [buscador de conceptos](frontend/src/assistant/conceptSearch.ts) compara palabras del texto y hasta cinco propuestas de [Swift](desktop/native/Concepts.swift). El texto del documento se trata como dato. Un término sugerido puede ser inexacto y no se utiliza para sumar importes.

### 3.8.0 · Trabajos similares con fuentes verificables

Consulta conceptos ya facturados por fecha y cliente. Apple Intelligence puede proponer sinónimos en el Mac y Facturamas localiza las líneas originales.

### 3.9.0 · Análisis financiero desde el asistente

Consulta ocho informes del perfil en el chat o en el panel Análisis. Puedes cambiar de periodo, retomar el borrador y revisar el origen de las cifras.

[El panel](frontend/src/assistant/FinanceInsights.tsx) y [el chat](frontend/src/assistant/conversation.ts) comparten el [servicio de lectura](frontend/src/assistant/financeSummary.ts) y los [cálculos](frontend/src/assistant/financeReports.ts). La sesión conserva solo el tipo de informe activo como referencia financiera. El puente admite una categoría cerrada y filtros compatibles. Los periodos se comprueban contra el calendario local. Una indicación de otro año o plazo puede continuar la tarea. Las frases ambiguas y los filtros no admitidos pueden requerir aclaración. El panel permite elegir el criterio directamente.

| Informe | Fuente y límites |
| --- | --- |
| Tesorería y riesgo | Facturas pendientes contrastadas con el diario, si está activo. Cobros por vencimiento, separados por divisa. Introducir saldo y pagos en el simulador no mueve dinero ni genera asientos. |
| Margen | Estimación sobre movimientos contabilizados en euros. Comprueba el intervalo y las fuentes pendientes que muestra el informe. |
| Concentración | Documentos con importe final positivo por NIF y divisa. Si falta el NIF, las ventas permanecen separadas. |
| Proveedores y gastos atípicos | Gastos registrados, con comprobación de proveedor, fecha, referencia, moneda e importe. Los avisos son indicios. |
| Comparación | Ventas por fecha de emisión. En el informe interanual el año actual se compara hasta la misma fecha del anterior. El botón Comparar años permite elegir ejercicios completos. |
| Asientos | Desglose de un asiento concreto o del último del diario. No permite cambiar apuntes. |
