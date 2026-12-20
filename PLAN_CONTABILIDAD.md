# Facturamas 2.1.0 · Contabilidad española

**Plan de desarrollo propuesto · 20 de diciembre de 2026**

Punto de partida en Facturamas 2.0.0 para macOS, compilación 2. Se conserva el plan inicial para contrastar sus objetivos con las entregas. Consulta el [alcance implementado y las limitaciones](CONTABILIDAD.md) antes de utilizar cada versión.

| Decisión | Propuesta |
|---|---|
| Primera versión útil | Cerrar un trimestre por perfil y entregar a la asesoría los libros y justificantes conciliados. |
| Primer paso | Validar tres casos con la asesoría y probar una factura de principio a fin en una base aislada. |
| Esfuerzo orientativo | 18–26 semanas con dos personas de desarrollo y apoyo contable. Reestimar tras probar la migración. |
| Riesgo prioritario | Revisar ya las obligaciones de Facturamas como software de facturación, también para la versión 2.0.0. |

[Libros por perfil](#3-qué-libros-necesita-cada-perfil) · [Asientos y ejemplo](#4-qué-asiento-genera-cada-acción) · [Hitos de desarrollo](#8-secuencia-de-desarrollo) · [Revisión normativa](#9-revisión-normativa-antes-de-distribuir) · [Pruebas](#10-pruebas-que-condicionan-la-entrega)

## Seguimiento de las entregas

| Versión | Trabajo comprobado con datos de prueba | Alcance que sigue abierto |
|---|---|---|
| [2.1.0](https://github.com/javiulacia/facturamas/releases/tag/v2.1.0) | Partida doble, documentos, pagos, cierres trimestrales, copias por perfil y recuperación tras interrupción. | Revisión fiscal independiente, emisión de rectificativas, diseño oficial de libros y piloto con asesoría. |
| [2.2.0](https://github.com/javiulacia/facturamas/releases/tag/v2.2.0) | Activos, existencias, ajustes, cierre con apertura e informes de trabajo. | Estados financieros completos, fiscalidad del resultado, calendarios con cierre no trimestral y depósito. |
| [2.3.0](https://github.com/javiulacia/facturamas/releases/tag/v2.3.0) | Seis tratamientos de compra, anticipos completos, conciliación posterior y hojas de comprobación de módulos y caja. | Integración fiscal completa de módulos y caja, prorrata definitiva, diferencias de cambio y varias actividades por perfil. |

Estas publicaciones contienen código fuente. No constituyen una validación de los hitos fiscales ni de los canales de distribución descritos en el plan original.

## 1. Qué debería poder hacer el usuario

Al terminar el trimestre, una persona que trabaja con Facturamas podrá abrir un perfil, comprobar qué ha facturado, qué le deben, qué debe a sus proveedores y qué IVA ha registrado. Desde cualquier saldo podrá llegar a los asientos, las facturas, los justificantes y los movimientos que lo explican. Podrá entregar a su asesoría los libros del periodo con una relación de incidencias pendientes.

**Objetivo de la primera entrega** · Completar un ciclo de venta, compra, cobro, pago y cierre trimestral en euros para autónomos en estimación directa y sociedades mercantiles de servicios en territorio común con IVA general. El piloto incluirá un profesional, un empresario individual y una sociedad. Mantendrá la app local, las pestañas de macOS, la separación por perfil y el funcionamiento sin IA.

**Criterio contable** · Todo flujo tendrá un resultado explícito. Una operación económica documentada producirá un asiento o una propuesta pendiente de revisión. Una previsión o una ficha de contacto conservará la relación con los futuros asientos. Así se podrá consultar un presupuesto aceptado sin inflar las ventas y cobrar una factura sin contabilizar el ingreso dos veces.

**Límite de la entrega** · Se entregarán libros de trabajo, exportaciones y controles para los casos validados. La formulación íntegra de cuentas anuales, la presentación electrónica de impuestos, la legalización y el depósito registral tienen hitos propios. En la primera versión el usuario verá qué falta antes de utilizar un informe como definitivo.

## 2. Diagnóstico de la versión 2.0.0

| Punto del proyecto | Situación observada | Cambio prioritario |
|---|---|---|
| [Facturas](backend/internal/services/invoice.go) y [repositorio](backend/internal/repositories/invoice.go) | La aplicación redondea importes en coma flotante por línea. Permite editar y borrar. El estado pagado carece de fecha real, medio e importe del cobro. La revisión técnica puede cambiar al regenerar el PDF. | Introducir borrador real, emisión, rectificación, vencimientos y liquidaciones separadas. Identificar los cambios económicos con independencia del PDF. |
| [Presupuestos](backend/internal/services/budget.go) y [programaciones](backend/internal/services/invoice_schedule.go) | Ambos reutilizan el alta de factura y tienen una clave de origen para reintentos. También hay generación de vencidas al iniciar o consultar. | Centralizar la emisión, incluir altas manuales y duplicados, y hacer que consultar un listado sea una operación de lectura. |
| [Finanzas](backend/internal/handlers/finance.go) y [captura de gastos](frontend/src/pages/FinancePage.tsx) | Gastos y banco guardan datos en JSON. Hay importes decimales y en céntimos. El proveedor es texto libre. | Crear proveedores, recibidas, documentos y cuentas bancarias estructuradas. Conservar los campos originales de las importaciones. |
| [Conciliación](frontend/src/assistant/bankAnalysis.ts) | Sugiere ingresos compatibles con facturas pendientes. | Persistir los vínculos confirmados, incluir pagos a proveedores y llevar el saldo pendiente de cada documento. |
| [Perfiles](backend/internal/domain/invoice.go) y [calendario](frontend/src/pages/FiscalCalendarPage.tsx) | Dos tipos de perfil. El calendario fija 2026 y trata al autónomo como societario. | Configurar actividades, regímenes, ejercicio y fechas por perfil. Mostrar la vigencia de cada calendario. |
| [Base local](desktop/main.mjs) y [copias](backend/internal/services/backup.go) | MongoDB en modo autónomo y copias JSON v4. La restauración sustituye varias colecciones. | Diseñar la recuperación ante cortes y la copia v5 antes de activar la contabilización. |

## 3. Qué libros necesita cada perfil

Al activar **Configuración → Contabilidad**, pedir solo lo que falte. Mostrar un resumen editable de los libros que se habilitarán y explicar el motivo de cada uno. Si se desconoce el régimen, guardar la configuración como pendiente y permitir una simulación.

1. **Identidad y ámbito.** Reutilizar NIF, razón social y tipo de perfil. Confirmar territorio fiscal, actividad o actividades y epígrafes del IAE. Separar las actividades de un mismo titular dentro del perfil. Avisar si otro perfil usa el mismo NIF, sin fusionarlos.
2. **Autónomo.** Distinguir actividad profesional y empresarial, carácter mercantil cuando proceda, estimación directa normal o simplificada, objetiva y criterio temporal aplicable. La condición de socio de una sociedad no determina por sí sola los libros.
3. **Sociedad.** Solicitar inicio y fin del ejercicio, plan contable aplicable y modelo de cuentas anuales. Ofrecer PGC y PGC de Pymes según elegibilidad y opción confirmada. Registrar el ejercicio de elección y comprobar las condiciones de permanencia. [PGC](https://www.boe.es/buscar/act.php?id=BOE-A-2007-19884) · [PGC de Pymes, arts. 2 a 4](https://www.boe.es/buscar/act.php?id=BOE-A-2007-19966).
4. **Impuestos.** Recoger régimen de IVA por actividad, periodicidad, exenciones, deducción, prorrata, SII y retenciones soportadas o practicadas. Diferenciar el criterio de cobros y pagos en IRPF del régimen especial del criterio de caja en IVA.
5. **Arranque.** Elegir fecha de corte, cuentas bancarias y caja, saldos de apertura, facturas pendientes, plan de subcuentas y alcance de la importación. Guardar la configuración con fecha de vigencia para no recalcular periodos anteriores al cambiar de régimen.

| Perfil o actividad | Libros e informes que debe preparar el producto |
|---|---|
| Sociedad mercantil y empresario individual mercantil en estimación directa normal | Diario e Inventarios y Cuentas Anuales. Incluir balance inicial, balances de comprobación de sumas y saldos al menos trimestrales, inventario de cierre y cuentas según el modelo aplicable. Mayor y auxiliares para consulta y control. |
| Empresario individual en directa simplificada o en directa normal con actividad no mercantil | Ventas e ingresos, compras y gastos y bienes de inversión. |
| Profesional en directa normal o simplificada | Ingresos, gastos, bienes de inversión y provisiones de fondos y suplidos. |
| Estimación objetiva | Configuración específica posterior. Contemplar conservación ordenada de documentación, bienes de inversión si deduce amortizaciones y ventas o ingresos cuando proceda. No aplicar el esquema de directa por defecto. |
| IVA, con independencia de la forma jurídica | Expedidas y recibidas según régimen. Bienes de inversión cuando haya que regularizar deducciones y determinadas operaciones intracomunitarias cuando correspondan. Evaluar la obligación de SII por separado. |

El **Mayor** estará disponible en todos los perfiles como herramienta de control. El sistema mantendrá la partida doble internamente y generará los libros fiscales específicos por actividad. Para un mismo contribuyente, consolidar lo que corresponda a su liquidación sin mezclar perfiles. Una operación asignada a varias actividades exigirá un reparto que sume el 100 %.

Fundamento de la matriz en el [Código de Comercio, arts. 25 a 30 y 34](https://www.boe.es/buscar/act.php?id=BOE-A-1885-6627), la [Ley del Impuesto sobre Sociedades, art. 120](https://www.boe.es/buscar/act.php?id=BOE-A-2014-12328), el [Reglamento del IRPF, art. 68](https://www.boe.es/buscar/act.php?id=BOE-A-2007-6820), la [Orden HAC/773/2019, arts. 2 a 12](https://www.boe.es/buscar/act.php?id=BOE-A-2019-10487) y el [Reglamento del IVA, arts. 62 a 70](https://www.boe.es/buscar/act.php?id=BOE-A-1992-28925).

## 4. Qué asiento genera cada acción

Las cuentas son ejemplos configurables del [Plan General de Contabilidad](https://www.boe.es/buscar/act.php?id=BOE-A-2007-19884). Los ejemplos de ventas y compras suponen que la prestación y el devengo coinciden con la operación documentada. Validar fechas, naturaleza y régimen antes de automatizar. Separar fecha de emisión, operación, recepción, registro, devengo, vencimiento, cobro o pago y periodo fiscal.

| Acción | Resultado previsto | Control |
|---|---|---|
| Alta de cliente, proveedor o acreedor | Crear o vincular tercero y auxiliar 430, 400 o 410, según la relación. El tercero puede tener varios roles. | El alta deja saldo cero. Un saldo inicial requiere un asiento de apertura justificado. Conservar el NIF y nombre históricos en cada documento. |
| Presupuesto creado, enviado o aceptado | Registrar previsión y compromiso comercial. Al convertir, enlazarlo con la factura. | El presupuesto por sí solo no devenga ingreso ni IVA. Un servicio ya prestado pendiente de facturar exige evaluar su propio devengo. |
| Anticipo cobrado antes de prestar un servicio sujeto | Registrar el cobro, documento de anticipo, 438 y cuota 477 cuando corresponda. Aplicarlo en la factura final. | Un único hecho para el anticipo y el abono bancario. Descontar la base y cuota ya registradas al facturar el resto. [Ley del IVA, art. 75](https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740). |
| Factura emitida manual, convertida o programada | Debe 430. Haber 705 para servicios o 700 para mercaderías y 477 para IVA repercutido. | Un asiento por operación. Borradores, plantillas, reintentos, impresiones, regeneración del PDF y descarga en ZIP no repiten la venta. |
| Recibida de proveedor o acreedor | Debe 60x, 62x o 2xx según compra, servicio o activo, y 472 por la cuota deducible. Haber 400 o 410. | Conservar número externo, fecha de recepción, original y desglose de tipos. Distinguir gasto e inversión. El IVA no recuperable se incorpora al coste cuando proceda. |
| Gasto con justificante | Clasificar y acreditar el gasto. Si existe recibida, vincularla. Si ya está pagado, registrar o enlazar también el pago. | Sin evidencia suficiente, dejar el IVA pendiente de revisión. Separar la deducibilidad del gasto de la del IVA. Convertir un gasto en recibida no genera un segundo cargo. |
| Cobro o pago total o parcial | Cobro ordinario al Debe 572 o 570 y al Haber 430. Pago al Debe 400 o 410 y al Haber 572 o 570. | Saldo y estado derivados de las aplicaciones. Admite varios cobros por factura, un pago para varias facturas, devoluciones y abonos. |
| Retenciones | Desglosar retención prevista y efectiva. Soportada en 473 y practicada en 4751 según el supuesto. | Aplicar la regla temporal que corresponda. En el caso general del IRPF, distinguir la fecha de satisfacción o abono de la fecha de factura. [Reglamento del IRPF, art. 78](https://www.boe.es/buscar/act.php?id=BOE-A-2007-6820). |
| Extracto bancario, transferencias y comisiones | Importar para conciliar. Vincular con un pago existente o crear uno al confirmar. Traspaso entre subcuentas 572 y comisión en 626 cuando proceda. | El saldo del extracto no es el importe del movimiento. No convertir automáticamente cada abono en venta o cada cargo en gasto. |
| Rectificación, devolución o error contable | Referenciar el original y emitir rectificativa cuando proceda. En el diario, registrar la diferencia o la reversión y el reemplazo vinculados. | Conservar original, causa, fecha, usuario local, efectos fiscales y periodo afectado. Una reversión contable sola no corrige una factura. [Reglamento de facturación, art. 15](https://www.boe.es/buscar/act.php?id=BOE-A-2012-14696). |
| Operación sin factura | Asiento manual cuadrado, con concepto y evidencia. Plantillas para apertura, aportaciones, nóminas resumidas, préstamos, amortizaciones, impuestos y periodificaciones. | Obligar a especificar el tratamiento fiscal si afecta a libros. Revisar movimientos de socios o del titular antes de clasificarlos. |

### Ejemplo de aceptación de extremo a extremo

Una sociedad de servicios empieza el periodo sin saldos. Acepta un presupuesto de 1.000 € más IVA, presta el servicio, emite la factura, cobra en dos plazos y recibe y paga una factura de asesoría. El ejemplo utiliza un IVA del 21 % íntegramente deducible en la compra, sin retenciones, saldos previos ni otros ajustes.

| Hecho | Debe | Haber |
|---|---|---|
| Aceptación del presupuesto | Sin movimiento | Sin movimiento |
| Emisión por el servicio prestado | 430 Cliente · 1.210 € | 705 Servicios · 1.000 € y 477 IVA · 210 € |
| Primer cobro | 572 Banco · 500 € | 430 Cliente · 500 € |
| Segundo cobro | 572 Banco · 710 € | 430 Cliente · 710 € |
| Factura de la asesoría | 623 Profesionales · 100 € y 472 IVA · 21 € | 410 Acreedor · 121 € |
| Pago de la asesoría | 410 Acreedor · 121 € | 572 Banco · 121 € |

**Resultado comprobable antes de liquidar el IVA** · Cinco asientos, 2.662 € en cada lado del Diario, saldos de cliente y acreedor a cero, banco 1.089 €, resultado antes de impuestos 900 € e IVA neto de 189 €. Una factura expedida y una recibida. Importar de nuevo el extracto o restaurar la copia conserva las mismas cifras. Al confirmar la liquidación en este supuesto, cargar 477 por 210 € y abonar 472 por 21 € y 4750 por 189 €. Su pago será un movimiento posterior.

## 5. Arquitectura y garantías

### Núcleo en Go

Crear el dominio en `backend/internal/accounting`. Mantener React como capa de entrada, revisión y consulta. La misma función de cálculo se usará en la previsualización, confirmación y pruebas. Ningún modelo de IA decidirá el asiento definitivo.

| Componente | Datos y reglas |
|---|---|
| Configuración, ejercicio y periodo | `profileId` obligatorio, actividad, marco contable, versión de reglas, vigencia, moneda, periodos abiertos o bloqueados y fecha de corte. El ejercicio de una sociedad puede diferir del año natural. |
| Plan y terceros | Cuenta, subcuenta, naturaleza, vigencia, rol, tercero y cuenta bancaria vinculada. Prohibir borrar o reutilizar una cuenta con historial. Separar agenda global y datos fiscales por perfil. |
| Documentos y operaciones | Identificador estable, versión económica, tercero histórico, origen, fechas, desglose de bases, tipos, cuotas, retenciones, descuentos y referencias cruzadas. Guardar evidencia aunque se desactive la IA. |
| Asiento | Cabecera y líneas en un solo documento. Identificador, ejercicio, número correlativo, fecha contable, concepto, cuenta, tercero, Debe, Haber, desglose fiscal, vínculos y motivo de corrección. |
| Tesorería | Vencimientos, movimientos importados, cobros y pagos, y aplicaciones entre ellos con importes. La conciliación es un vínculo persistente. Deshacerla conserva el historial y distingue el vínculo de la reversión de un pago. |
| Libros y estados | Diario confirmado como base monetaria. Datos fiscales y documentales conservados junto a la operación. Mayor, saldos y libros reconstruibles con las reglas vigentes en la fecha del hecho. Cada cifra permite abrir el detalle que la compone. |

**Importes.** Usar céntimos enteros para EUR en asientos y aritmética decimal exacta para precios, cantidades, descuentos y porcentajes. Definir redondeo por línea, desglose por tipo y control contra totales del original. Preservar el importe histórico y explicar diferencias de un céntimo. Conservar otras monedas en sus documentos y bloquear su inclusión en totales EUR hasta contar con conversión, fuente, fecha y diferencias de cambio.

**Validación.** En cada asiento confirmado, Debe = Haber, al menos dos líneas, un solo lado positivo por línea, cuenta admitida y ejercicio abierto. Comprobar perfil y titularidad en cada lectura, mutación, adjunto y exportación. Rechazar peticiones contables sin perfil explícito. Confirmar con revisión si faltan datos, hay discrepancias o el supuesto no tiene regla aprobada.

**Estados.** Distinguir borrador comercial, documento emitido o recibido, propuesta contable, asiento confirmado y correcciones posteriores. Confirmación automática optativa para reglas comprobadas. La bandeja de incidencias explicará lo que falta y permitirá resolverlo desde el documento. Una modificación de la ficha del cliente nunca cambiará un asiento anterior.

### Evitar duplicados y pérdidas

La edición local usa un servidor MongoDB autónomo. [MongoDB no ofrece transacciones entre documentos en ese modo](https://www.mongodb.com/docs/manual/data-modeling/enforce-consistency/transactions/). Se propone conservar el despliegue actual y demostrar estas garantías en el primer hito.

1. Guardar el documento y su intención de contabilizar en **la misma escritura**. Registrar una clave estable para cada alta manual, conversión, ocurrencia programada, cobro, pago y rectificación. El reintento de la misma acción devuelve el mismo resultado. Una clave reutilizada con datos distintos devuelve conflicto.
2. Procesar en orden por perfil y ejercicio, usando un único escritor con control de concurrencia. Crear índices únicos sobre perfil, tipo de hecho, origen y versión económica, y sobre perfil, ejercicio y número de asiento. La secuencia de facturas es independiente de la del Diario. Evitar huecos silenciosos y asignar números definitivos al confirmar.
3. Guardar todas las líneas juntas y reconstruir saldos a partir de las operaciones confirmadas. Validar el pendiente de cada documento antes de liquidarlo. Si dos pestañas intentan cobrar el mismo saldo, solo una puede aplicarlo. Mantener la asignación de un pago múltiple en una misma operación.
4. Si hay un corte después de guardar el origen o el asiento, reanudar al abrir la app. Verificar los vínculos antes de marcar como completado. Impedir cierres y exportaciones definitivas con operaciones incompletas. Si el prototipo no demuestra estas garantías, resolver la persistencia transaccional antes de activar la escritura real.
5. Conservar los asientos confirmados. Corregir mediante nuevos registros enlazados. Deshabilitar borrados físicos, edición destructiva, vaciados y restauraciones que puedan sobrescribir el historial sin controles. Registrar cambios de reglas, reaperturas, exportaciones y restauraciones con fecha y motivo.

### Migración y copias por perfil

- **Actualizar sin contabilizar a ciegas.** Al actualizar, la contabilidad empieza sin activar en cada perfil existente. Hacer copia verificable previa. Ofrecer simulación con recuentos, totales por moneda, coincidencias y anomalías. No alterar documentos, series, PDF ni copias históricas.
- **Elegir un camino por fecha de corte.** O bien apertura con saldos validados y detalle de pendientes, o bien reconstrucción desde una fecha con saldo previo y operaciones posteriores. Impedir que el mismo documento figure en ambos. Una factura marcada como pagada sin fecha o cuenta quedará para revisión. Nunca usar la fecha de edición como fecha de cobro.
- **Detectar duplicados.** Contrastar proveedor, identificador fiscal, serie, número original, fecha e importe. Revisar coincidencias ambiguas, IVA sin desglose, cantidades negativas, activos y movimientos sin cuenta. No deducir saldo ni comisión a partir de la diferencia entre `amountCents` y `totalCents` sin conocer el formato importado.
- **Copia v5.** Incluir configuración, actividades, reglas, cuentas, terceros, adjuntos, documentos, asientos, liquidaciones, conciliaciones, bitácora, cierres y contadores del perfil. Mantener lectura de v1 a v4. No incluir credenciales, permisos de carpetas ni datos ajenos. Adaptar copias manuales e iCloud Drive. Solicitar acceso a la carpeta al restaurar en otro Mac.
- **Restauración segura.** Validar referencias, formato, totales e índices en un área temporal. Pausar escrituras, programaciones y copias concurrentes. Registrar de forma duradera el progreso del cambio y poder volver al estado previo tras una interrupción. Una copia antigua se previsualiza antes de recuperar datos. Rechazar una restauración que elimine asientos posteriores o permita reutilizar numeración emitida. Comparar totales, adjuntos y huellas de los demás perfiles tras cada prueba.

## 6. Ventanas y flujo de trabajo

Mantener la barra lateral plegable, el azul de la aplicación y las pestañas. Integrar las rutas en [views.ts](frontend/src/workspace/views.ts) y [ViewPane.tsx](frontend/src/workspace/ViewPane.tsx), con títulos, navegación, búsqueda y filtros que conserven perfil y ejercicio.

- **Facturación** · Mantener la ruta actual de Emitidas. Añadir Recibidas con listado y ficha independiente. En la ficha, original a un lado y campos al otro. Mostrar «Ver asiento», «Registrar cobro/pago», «Rectificar» y el saldo. Permitir guardar PDF o imagen sin depender del escáner.
- **Agenda** · Añadir Proveedores y acreedores con subcuentas, movimientos, facturas, vencimientos y saldo. Abrir la ficha en otra pestaña. Permitir a un cliente ser también proveedor con auxiliares separados.
- **Finanzas** · Separar el formulario y el listado de Gastos y Banco. Añadir «Vincular recibida» y «Convertir en recibida». Conciliación con extracto, candidatos, diferencia restante y confirmación. Mostrar cuenta, fecha, referencia y desglose de cada coincidencia.
- **Contabilidad** · Bandeja de pendientes, plan de cuentas, Diario, Mayor, sumas y saldos, balance, pérdidas y ganancias, inmovilizado, libros fiscales y cierres. En el editor indicar Debe, Haber y diferencia en tiempo real. Navegación en ambos sentidos entre saldo, asiento y documento.
- **Resumen y calendario** · Separar contratado, facturado, devengado, cobrado y previsto. Mostrar un panel útil aunque solo existan compras o bancos. Calendario por ejercicio, ámbito y régimen con fuente y fecha de actualización. Evitar presentar una fecha de otro ejercicio como vigente.

## 7. Libros, cierres y entregables para la asesoría

**Cada mes o trimestre**

1. Revisar documentos pendientes, facturas rectificativas, diferencias de redondeo, duplicados y movimientos sin clasificar. Conciliar saldos inicial y final de cada banco con los movimientos confirmados. Justificar las partidas en tránsito.
2. Obtener Diario por fecha y número, Mayor con saldo inicial, movimientos y saldo acumulado, auxiliares por tercero y balance de sumas y saldos. Distinguir vencido, pendiente y pagado. Comprobar que auxiliares y cuentas de control coinciden.
3. Generar los libros aplicables con identificador de factura, fecha, tercero, NIF, concepto, base, tipo, cuota, cuota deducible, retención, actividad, periodo y referencia al documento. Desglosar facturas con varios tipos. Separar IVA al 0 %, exención y no sujeción. Mostrar la causa y documentación exigible según la operación.
4. Conciliar bases y cuotas de libros con 472 y 477 antes de liquidar. Explicar diferencias temporales, cuotas pendientes, compensaciones anteriores y ajustes. Distinguir la liquidación del IVA de su ingreso, devolución o compensación. Ofrecer un resumen para contrastar con el modelo 303. Aplicar el mismo criterio a la información para el 130 cuando proceda.
5. Exportar PDF para lectura, CSV para intercambio y XLSX conforme al diseño aplicable del ejercicio. La AEAT distingue el [formato de IVA e IRPF y el de IVA de personas jurídicas fuera del SII](https://sede.agenciatributaria.gob.es/Sede/iva/facturacion-registro/libros-registro-iva/libro-registro-soporte-electronico.html). Versionar las plantillas y comprobar tipos de celda, columnas, fechas, decimales, códigos, totales y referencias. Proteger los campos de texto contra fórmulas al exportar. No etiquetar una hoja como compatible con la AEAT hasta validar su diseño.
6. Confirmar el bloqueo del periodo y guardar una copia reproducible de informes, versión de reglas y ajustes. Impedir que una programación atrasada o una importación escriba en un periodo cerrado. Canalizar correcciones mediante el procedimiento adecuado y registrar la justificación de cualquier reapertura. Diferenciar bloqueo contable y declaración ya presentada.

**Al cierre del ejercicio**

Preparar inventario y fichas de activos con coste, fecha de puesta en uso, vida útil, amortizaciones, bajas y diferencias fiscales. Distinguir inmovilizado contable, bienes de inversión de IRPF y bienes sujetos a regularización de IVA. Revisar existencias, operaciones pendientes de factura, periodificaciones, deterioros, impuestos, regularización del resultado, cierre y apertura del siguiente ejercicio. Repetir un cierre sin cambios no puede duplicar la apertura.

Para sociedades, completar por fases balance, pérdidas y ganancias, memoria y, cuando correspondan, cambios en el patrimonio neto y flujos de efectivo. Incorporar comparativos, mapeo de cuentas y validaciones del modelo normal, abreviado o de Pymes. La memoria y los acuerdos societarios requieren información que el Diario no contiene. Separar los libros societarios, la legalización telemática y el depósito de cuentas. [Ley de Sociedades de Capital, arts. 253 a 262 y 279](https://www.boe.es/buscar/act.php?id=BOE-A-2010-10544) · [Ley 14/2013, art. 18](https://www.boe.es/buscar/act.php?id=BOE-A-2013-10074).

La primera entrega generará las consultas y el paquete trimestral. El cierre anual completo será el siguiente hito. Mientras tanto, permitir descargar el detalle para que la asesoría complete el ejercicio, sin marcarlo como cerrado definitivamente. Aplicar conservación documental por tipo y periodo, con el mínimo mercantil general de seis años desde el último asiento cuando corresponda y posibles plazos especiales. [Código de Comercio, art. 30](https://www.boe.es/buscar/act.php?id=BOE-A-1885-6627).

## 8. Secuencia de desarrollo

Los hitos H0 a H7 son incrementos internos de **2.1.0**. La estimación orientativa de 18 a 26 semanas de calendario supone dos personas de desarrollo, una centrada en Go y datos y otra en React y macOS, con revisión contable y pruebas durante cada hito. Revisar la estimación al terminar H0 y H1. No incluye los proyectos normativos externos del apartado 9 ni los plazos de revisión de Apple.

| Hito | Semanas | Resultado que se puede probar | Criterio para avanzar |
|---|---:|---|---|
| H0 · Alcance y reglas | 1–2 | Tres perfiles ficticios, matriz fiscal, conceptos y cuentas por defecto. Evaluación del software de facturación actual. | Asesoría valida los ejemplos, los supuestos excluidos y el tratamiento de anticipos, IVA e IRPF. |
| H1 · Integridad y migración | 3–4 | Importes exactos, eventos duraderos, recuperación, simulación de migración, copia v5 y restauración en una base aislada. | Un corte en cada paso y dos reintentos concurrentes producen una única operación completa. Otro perfil permanece intacto. |
| H2 · Diario y perfiles | 2–3 | Asistente de configuración, ejercicio, apertura, plan, asiento manual, correcciones, Diario, Mayor y sumas y saldos. | Rechazo de descuadres y accesos cruzados. Mayor y sumas y saldos reproducen la apertura. |
| H3 · Ventas | 2–3 | Emitidas, conversiones, duplicados, programaciones, anticipos y rectificativas. | Todas las vías pasan por la misma regla. Aceptar un presupuesto, reimprimir o reintentar no crea asientos extra. |
| H4 · Compras | 3–4 | Proveedores, acreedores, recibidas, gastos, adjuntos, varios tipos, retenciones, bienes de inversión y suplidos. | Vincular gasto y recibida conserva un único coste. Los documentos incompletos generan incidencias visibles. |
| H5 · Tesorería | 2–3 | Cuentas, extractos, pagos y cobros parciales, conciliación múltiple, comisiones, devoluciones y traspasos. | El saldo cuadra con el extracto y las partidas justificadas. Se puede deshacer una conciliación sin borrar la venta. |
| H6 · Libros y trimestre | 3–4 | Libros por régimen, balance y resultados provisionales, exportaciones para asesoría, revisión y bloqueo trimestral. | El caso del apartado 4 cuadra al céntimo. Un segundo revisor reproduce las cifras desde los documentos y verifica las hojas. |
| H7 · Piloto y distribución | 2–3 | Instalación limpia y actualización desde 2.0.0, comprobaciones en el DMG y en el entorno aislado de la tienda, documentación y pruebas con datos ficticios. | Piloto sin pérdida de datos, duplicados ni diferencias inexplicadas. Revisión fiscal y técnica de los ámbitos ofrecidos antes de distribuir. |

**Primer ciclo de trabajo** · Preparar los tres perfiles de prueba y sus resultados esperados. Hacer que una venta de servicios de 1.000 € más IVA aparezca una sola vez en el Diario, el Mayor del cliente y el libro de expedidas. Interrumpir el proceso entre escrituras, volver a abrir, exportar, restaurar y comparar. Probar este recorrido de principio a fin antes de multiplicar las reglas.

**Después de 2.1.0**

- **2.2.0 propuesta** · Cierre y apertura anuales, amortización contable y fiscal, inventario, periodificaciones, resultado, impuestos y cuentas anuales. Añadir comprobaciones de retenciones y resúmenes para los modelos que correspondan, con revisión profesional. [Catálogo de modelos de la AEAT](https://sede.agenciatributaria.gob.es/Sede/presentar-consultar-declaraciones-modelo.html).
- **2.3.0 propuesta** · Ampliar por grupos validados a estimación objetiva, criterio de caja, prorrata, recargo de equivalencia, inversión del sujeto pasivo, intracomunitarias, importaciones y divisas. Mientras falte una regla, identificar el caso y excluirlo del cierre automático. Mantener el original para completar la operación con la asesoría.
- **Ámbitos independientes** · Regímenes forales, TicketBAI, IGIC, IPSI, SII y presentación directa requieren requisitos y pruebas propios. Priorizar según perfiles reales y calendario legal. No ofrecer un libro local como sustituto del [SII](https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/manual-iva-2026/capitulo-10-obligac-formales-suj-registro/obligaciones-materia-libros-registro-iva/obligaciones-contables-sujetos-pasivos.html).

## 9. Revisión normativa antes de distribuir

**Prioridad inmediata para la versión que ya factura.** La revisión del código muestra rutas de modificación y borrado de emitidas. No se ha identificado un circuito completo de registros de facturación de alta y anulación ni una declaración responsable por versión. Es una señal para auditar el alcance de Facturamas como producto de facturación antes de su distribución. La aceptación técnica de un paquete por Apple no acredita su adecuación fiscal.

| Frente | Decisión y prueba necesarias |
|---|---|
| Sistemas informáticos de facturación (SIF) | Determinar con asesoría la posición del productor y los usuarios, las exclusiones y la modalidad aplicable. La [AEAT diferencia los plazos](https://sede.agenciatributaria.gob.es/Sede/iva/sistemas-informaticos-facturacion-verifactu/preguntas-frecuentes/cuestiones-generales-ambitos-aplicacion.html) y sitúa el plazo general del productor afectado en el 29 de julio de 2025, con la salvedad de determinados contratos de mantenimiento. La [ampliación para usuarios hasta antes del 6 de octubre de 2028](https://sede.agenciatributaria.gob.es/Sede/iva/sistemas-informaticos-facturacion-verifactu/nota-informativa-ampliacion-plazo-adaptacion-facturacion.html) tiene otro alcance. Revisar ya la edición distribuida y la de la tienda. |
| Diseño del módulo SIF | Si resulta aplicable, especificar registros de alta y anulación, integridad, trazabilidad y encadenamiento, QR y leyendas, envío y reintentos o conservación y controles de la modalidad elegida, verificación y declaración responsable por versión. Diferenciar los registros de facturación de los asientos. Comprobar que restaurar una copia no rompe la continuidad. [RD 1007/2023, disposición final cuarta y arts. 7 a 16 del reglamento](https://www.boe.es/buscar/act.php?id=BOE-A-2023-24840). |
| Factura electrónica entre empresas y profesionales | Diseñar identificadores, originales estructurados, estados y pagos interoperables desde H1. Tratar emisión, recepción y comunicación de estados como un proyecto paralelo con pruebas propias. Según el [calendario de la AEAT](https://sede.agenciatributaria.gob.es/Sede/iva/factura-electronica/calendario-implantacion.html), para la emisión y recepción en el ámbito obligado hay hitos el 6 de octubre de 2027 para quienes superen 8 millones de euros de volumen de operaciones a efectos del IVA el año natural anterior y el 6 de octubre de 2028 para el resto. Los estados de pago tienen su propio calendario. Un PDF por sí solo no cubre este proyecto. |

El plan técnico sirve para organizar el desarrollo. Antes de liberar cada ámbito, contrastar las normas vigentes, las operaciones reales que se admitirán y los casos de prueba con un especialista fiscal y contable. Si se identifican obligaciones de producto pendientes, darles prioridad sobre el calendario comercial.

## 10. Pruebas que condicionan la entrega

| Prueba | Resultado esperado |
|---|---|
| Autónomo profesional y sociedad con la misma serie, cliente y número | Saldos, contadores y libros separados. El profesional dispone además de provisiones y suplidos. Una consulta sin perfil o con referencias cruzadas se rechaza. |
| Profesional con 1.000 € de base, IVA del 21 % y retención ilustrativa del 15 % | Bruto de 1.210 €, retención prevista de 150 € y neto de 1.060 €. Distinguir cobro, retención efectiva y periodo. Una empresa que paga a un profesional puede practicar retención. |
| Anticipo de 242 € y servicio final de 1.000 € más 210 € de IVA | Base anticipada 200 €, IVA anticipado 42 €, pendiente de cobro 968 € y total de IVA acumulado 210 €. |
| Compra con 100 € al 21 % y 50 € al 10 % | Base de 150 €, cuotas de 21 € y 5 €, total 176 €. Si solo se admite la mitad de la primera cuota y la segunda completa, IVA deducible 15,50 € y coste 160,50 € en este supuesto. |
| Factura del trimestre anterior recibida después, rectificativa y programación pendiente | Elegir el periodo aplicable mediante reglas explícitas. Preservar el informe ya cerrado. La rectificación mantiene el vínculo al documento original. |
| Banco con transferencia interna, comisión, pago parcial y extracto repetido | Ningún ingreso ficticio, comisión única, saldo pendiente exacto, aviso de posible duplicado sin descartar dos movimientos legítimos iguales. |
| Dos actividades, dos ejercicios y cambio de configuración | Libros por actividad y fechas de vigencia respetadas. Un cierre de sociedad no fuerza un cierre del año natural en todas las vistas. |
| Copias antiguas, daño en adjunto, corte de corriente y restauración selectiva | Conservar el estado anterior si falla la validación. Recuperar la última operación íntegra. Repetir la restauración sin duplicar ni cruzar información. |
| Instalación limpia sin IA ni iCloud y actualización con IA e iCloud disponibles | La contabilidad funciona en ambos casos. Se conserva el alta inicial vacía, el desbloqueo local y la autorización de carpeta por perfil. |

Ejecutar pruebas unitarias de cálculo y reglas en Go, integración con MongoDB temporal mediante `FACTURAMAS_TEST_MONGOD`, pruebas de interfaz en Vitest y pruebas de la aplicación firmada con almacenamiento aislado. Incorporar cada incidencia reproducible al conjunto de regresión. Mantener datos fiscales reales, copias, credenciales y binarios fuera del repositorio.
