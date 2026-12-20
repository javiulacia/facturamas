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
