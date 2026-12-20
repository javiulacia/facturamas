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
