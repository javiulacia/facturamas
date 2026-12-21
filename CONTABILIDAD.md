# Contabilidad de Facturamas para macOS

Libros locales de trabajo por emisor. Revisa las cifras con tu asesoría antes de usarlas para declarar. Conserva los justificantes y una copia independiente por perfil.

## 2.1.0 · Del documento al cierre trimestral

Diario, Mayor, sumas y saldos, facturas recibidas, proveedores y conciliación por perfil. Las copias v5 conservan el historial y los vínculos con facturas, gastos y banco.

### Empezar con datos existentes

1. Exporta una copia de cada perfil. Activa **Revisión contable → Configurar contabilidad** solo en el emisor elegido. Indica actividad, régimen, plan, mes del ejercicio, fecha de inicio y cuenta bancaria. El plan aporta una selección inicial de cuentas editable mediante altas. Tras el primer asiento se fijan el régimen, plan e inicio.
2. Elige si quieres contabilizar automáticamente ventas de servicios en euros con NIF y tipos del 4, 10 o 21 % en la cuenta 705. Esto incluye facturas compatibles ya emitidas desde la fecha inicial. Para otras ventas, deja la opción desactivada y revisa la cuenta en cada documento. Las facturas históricas marcadas como pagadas requieren comprobar y registrar los cobros sin duplicarlos.
3. Los presupuestos pasan al Diario al convertirse en factura emitida. Crear fichas de clientes o proveedores no genera saldos. En **Facturas recibidas** registra el proveedor, número original, base, cuota, parte deducible y retención. Si ya existe un gasto, parte de él desde **Revisión contable** para vincularlo al justificante.
4. En **Cobros y pagos** distribuye el importe entre documentos. Si partes del banco, el neto debe cuadrar con las imputaciones y la comisión. La retención se distribuye con el pago. Para corregir una conciliación, revierte su asiento con fecha y motivo. Una reversión contable conserva el documento original y no expide una factura rectificativa.
5. Contrasta los libros de IVA e IRPF y los saldos antes de liquidar el IVA y bloquear el trimestre. Un periodo con orígenes pendientes requiere revisión. La reapertura requiere motivo. Exporta el XLSX para la asesoría. El libro es de trabajo y carece de validación como formato oficial de la AEAT.

### Comprobación reproducible

En un perfil de prueba, una venta de 1.000 € más 210 € de IVA cobrada en dos partes de 500 € y 710 €, junto con una compra de 100 € más 21 € de IVA deducible pagada, produce cinco asientos antes de liquidar. El Debe y el Haber suman 2.662 € cada uno. El banco aumenta 1.089 €, el resultado es 900 € y la diferencia de IVA es 189 €. Este caso se comprueba en `TestAcceptance`.

### Límites del piloto

Trabaja inicialmente en euros y con IVA ordinario. La contabilización automática excluye documentos incompletos, monedas distintas y casos sin clasificar. Contrasta apertura, anticipos, suplidos, exenciones, rectificaciones y criterios especiales con tu asesoría. El bloqueo interno no presenta declaraciones. La aplicación tampoco realiza el depósito registral. La validación fiscal externa y la distribución firmada son pasos independientes de estas publicaciones de código fuente.

## 2.2.0 · Activos, informes y cierre del ejercicio

La contabilidad incorpora inmovilizado, amortización, existencias, periodificaciones, informes comparativos y una operación conjunta de regularización, cierre y apertura.

### Preparar el ejercicio

1. Registra la compra del activo una sola vez. En **Inmovilizado**, crea su ficha con cuenta 21, fecha de puesta en uso, coste, valor residual y vida útil. La ficha no vuelve a contabilizar la compra. La amortización lineal se calcula por meses completos, incluido el inicial, con redondeo acumulado. Anota por separado la cuantía fiscal del periodo. La baja prevista es sin contraprestación.
2. En **Existencias** indica el valor final comprobado de cada cuenta admitida. El asiento ajusta la diferencia con el saldo. En **Periodificaciones**, registra el importe diferido y aplica la reversión en su fecha. Comprueba los vencimientos y realiza los ajustes de impuestos y deterioros que procedan antes de cerrar los trimestres.
3. En **Informes anuales** compara el balance y la cuenta de resultados con el ejercicio anterior. Revisa la apertura de cada año, el mapa de cuentas y cualquier importe sin clasificar. Las vistas de IVA (303 y 390), retenciones (111 y 115) y resultados (130 o 200 según perfil) son ayudas para contrastar cifras. La distribución manual de retenciones se conserva en la pestaña y en su exportación. No se determina la obligación de declarar ni se calcula la cuota final.
4. Guarda una copia privada antes de usar **Cierre anual**. El asistente revisa el calendario, operaciones pendientes, amortizaciones y periodificaciones. El ejercicio debe haber alcanzado su último día y terminar en marzo, junio, septiembre o diciembre. Resuelve las incidencias y bloquea los trimestres. Si hay que ajustar uno de ellos, reábrelo con motivo antes del cierre anual.
5. Comprueba que no hay una apertura manual duplicada. Confirma la revisión e introduce una nota. La regularización lleva los saldos de gastos e ingresos al resultado (129), cierra el balance y lo abre al día siguiente. Un solo evento conserva los asientos. Los importes nulos se omiten. El bloqueo anual es definitivo para los trimestres afectados.

Los informes simplificados requieren revisión profesional. Memoria, estados de cambios en patrimonio y flujos de efectivo, ajustes fiscales completos, legalización y depósito quedan fuera del asistente. Consulta el [Plan General de Contabilidad](https://www.boe.es/buscar/act.php?id=BOE-A-2007-19884) y el [PGC de Pymes](https://www.boe.es/buscar/act.php?id=BOE-A-2007-19966) para contrastar tu caso antes del cierre.

## 2.3.0 · Compras especiales, anticipos y revisión fiscal

Compras con tratamientos específicos, anticipos de clientes y conciliación posterior con el banco. Nuevas hojas de trabajo para el criterio de caja y la estimación objetiva.

### Compras especiales

Abre **Facturas recibidas → Compra especial**. Indica el proveedor, la cuenta, el documento y la referencia que justifica el tratamiento. Se admite un solo desglose sin retención por documento especial. Conserva el justificante. Los porcentajes y el cambio los introduce el usuario. No vuelvas a registrar el mismo importe como gasto independiente.

| Opción | Qué se registra | Qué debes comprobar |
|---|---|---|
| Inversión del sujeto pasivo y adquisición intracomunitaria | La deuda con el proveedor es la base. Se registra la cuota autorrepercutida y, separadamente, la parte deducible. | Naturaleza de la operación, tipo, documentación y derecho a deducción. |
| Recargo de equivalencia | Base, IVA no deducible y recargo forman el coste y el importe a pagar. | Tipo y recargo que figuran en la factura. |
| Prorrata | Aplica el porcentaje entero confirmado sobre la cuota. | Porcentaje provisional y regularización anual con la asesoría. |
| IVA de importación | Solo la liquidación del DUA, con un acreedor 410. La base aduanera es informativa. | Contabiliza la compra original por separado y evita duplicar su coste. |
| Divisas | Compra sin IVA en origen, importe original con dos decimales y cambio en euros por unidad, con hasta ocho decimales. | Fecha, justificante del cambio y posibles diferencias de cambio posteriores. |

Contrasta cada supuesto con la [Ley del IVA](https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740), las [instrucciones de la AEAT sobre deducciones](https://sede.agenciatributaria.gob.es/Sede/iva/que-iva-soportado-puedo-deducir/calculo-iva-deducir-cuando-realizo-que.html) y su [guía de adquisiciones intracomunitarias e importaciones](https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/manual-iva-2026/capitulo-04-sujetos-pasivos-repercusion-impositivo/quienes-estan-obligados-declarar-sujetos-pasivos/adquisiciones-intracomunitarias-importaciones.html).

### Anticipos y conciliación

Desactiva el registro automático antes de emitir un anticipo. En **Revisión contable** elige anticipo de cliente para registrar su factura en 438. Debe contener una línea sin retención y el NIF del cliente. Registra el cobro completo. En la factura final usa una modalidad con cantidad editable (horas o días), incluye una línea de cantidad −1 por la base y el tipo de IVA ya anticipados y elige el anticipo cobrado del mismo cliente. Si se anticiparon 242 € y el servicio asciende a 1.210 € con IVA, quedan 968 € por cobrar y el IVA acumulado de este ejemplo es 210 €.

Si el movimiento del banco llega después de registrar un cobro o pago, vincúlalo al asiento existente con la misma fecha y neto. Desvincular una conciliación posterior exige motivo y conserva el asiento. Revertir el pago es una operación distinta.

### Regímenes que requieren revisión manual

Selecciona **Revisión manual de IVA y cierres** en configuración contable cuando corresponda. En estimación objetiva se activa automáticamente. Esta protección deshabilita la contabilización automática de ventas, la liquidación de IVA y los cierres. El Diario sigue por devengo. Las hojas se trabajan en la pestaña y se pueden exportar como CSV sin alterar los asientos.

- **Criterio de caja** permite revisar los cobros y pagos registrados, incluidos parciales, y el límite temporal tomando la fecha del documento como fecha de operación. Excluye las compras especiales. Comprueba las fechas y excepciones de tu caso en la [guía de criterio de caja de la AEAT](https://sede.agenciatributaria.gob.es/Sede/iva/regimenes-tributacion-iva/criterio-caja/contenido-regimen.html).
- **Estimación objetiva** permite ensayar unidades, rendimientos, reducciones y ajustes introducidos por el usuario. Comprueba actividad, ejercicio y módulos aplicables con tu asesoría. La simulación no comprueba la elegibilidad ni presenta el modelo 131.

### Límites pendientes del plan

Quedan pendientes la emisión guiada de facturas rectificativas, las actividades simultáneas con reglas distintas en un mismo emisor, la aplicación parcial de anticipos, la regularización fiscal automática de prorrata y caja, y el tratamiento completo de diferencias de cambio. La contabilidad especial se introduce en el formulario de compras, sin convertir automáticamente extractos o facturas históricas en divisa. Los informes requieren validación profesional. El programa no presenta impuestos, no genera el depósito oficial de cuentas y no acredita cumplimiento de SIF, SII ni regímenes forales.

## 2.4.0 · Consultar el trimestre desde el Resumen

Elige el emisor, el ejercicio y el trimestre. Con contabilidad activa en euros, la tarjeta de IVA toma las cuotas devengadas y deducibles de los libros. Abre la tarjeta para revisar el periodo. La diferencia es orientativa, antes de compensaciones y ajustes. Comprueba los avisos de operaciones pendientes. Si el régimen requiere revisión manual o las cuotas difieren del Mayor, la diferencia queda en blanco. Sin libros aplicables, la tarjeta indica únicamente el IVA de las ventas.

El resultado corresponde al trimestre elegido. Los saldos pendientes abarcan todos los periodos y tienen en cuenta los cobros y pagos parciales registrados. Las monedas se consultan por separado.

Abre **Configuración → Configuración contable** para consultar el plan del perfil. En **Sumas y saldos**, activa **Incluir cuentas sin movimientos** para ver también las cuentas sin apuntes. El listado inicial es parcial. Esta versión mantiene el motor contable y el formato de copia v5 de la 2.3.0.

## Comprobar los libros desde el asistente

Desde la 2.9.0, **Asistente → Chat** permite pedir el desglose de IVA de un trimestre, el resultado contable y los pendientes de gastos y banco. La consulta reutiliza las funciones de los informes y abre los detalles para revisión. El modelo no recibe asientos ni calcula las cifras. Los periodos parciales y las operaciones pendientes se indican junto al resultado. Los libros y las vistas manuales funcionan sin el asistente.
