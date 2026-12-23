# Calendario fiscal y acceso a la AEAT en macOS

Facturamas 4.0.0 para macOS. Revisión del 23 de diciembre de 2026.

| Para consultar | Documento |
| --- | --- |
| Condiciones, perfiles, excepciones, periodicidad y fuentes de los 17 modelos | [Matriz de obligaciones](MODELOS_AEAT.md) |
| Auditoría de los plazos, cambio de año y cierres distintos de diciembre | [Calendarios AEAT de 2026 y 2027](PLAZOS_AEAT.md) |
| Selección, importación, privacidad y prueba manual en el Mac | [Llavero de macOS](desktop/LLAVERO_HACIENDA.md) |

## Usar el calendario

1. Selecciona el autónomo o la sociedad. En **Configuración → Hacienda → Obligaciones fiscales**, elige el ejercicio. El territorio determina la cobertura. Se evalúa el régimen común de la AEAT con IVA peninsular o balear. La fiscalidad foral, la tributación compartida, Canarias, Ceuta y Melilla requieren revisión aparte. Los plazos municipales se consultan en la administración competente.
2. Revisa las sugerencias de la configuración contable, si existe. El alta fiscal se pregunta por separado. Las facturas, los justificantes y los asientos pueden aportar indicios de IVA, retenciones, alquileres u operaciones intracomunitarias. Un período sin movimientos conserva las obligaciones que resulten de tus respuestas. El calendario se puede usar sin contabilidad, certificado ni conexión a Internet.
3. Pulsa **Guardar respuestas** y **Ver calendario**. Elige el ejercicio fiscal y filtra por período, modelo o estado. Cada plazo dispone de acceso a la fuente oficial. El 200 usa el año del cierre. Los tres pagos del 202 se muestran en el año natural de sus vencimientos.
4. Abre **Por qué** para ver la regla y revisar la pregunta pendiente. Una sugerencia puede quedar **Por confirmar** incluso con el formulario completo, por ejemplo si solo hiciste pagos en algunos períodos o cambió el régimen. Comprueba los períodos afectados individualmente. **Aplica** y **No aplica** describen solo el supuesto evaluado.
5. Una vez contrastado el contribuyente en la sede, anota tu comprobación en la fila. El filtro **Con anotación manual** permite localizarlas. La sugerencia original sigue visible y puedes retirar la anotación con **Sin comprobar**. Una anotación tampoco acredita que hayas presentado una declaración.

El calendario se organiza por **ejercicio fiscal**, con datos publicados para vencimientos de 2026 y 2027. Hay una vista parcial de 2025 para los plazos que vencen en 2026. **Por determinar** indica que falta concretar el período o el cierre. **Pendiente de publicación** indica que no se dispone de una fecha revisada, en particular para vencimientos de 2028. Para un cierre distinto del 31 de diciembre se indica cuándo se usa el cálculo general de Sociedades y qué excepciones comprobar.

### Ejemplo de comprobación del 4T de 2026

Con los modelos que correspondan y periodicidad trimestral, filtra por **2026 → 4T**. Contrasta cada fila con los [plazos oficiales de 2027](https://sede.agenciatributaria.gob.es/Sede/ayuda/calendario-contribuyente/calendario-contribuyente-2027/plazos-presentacion-autoliquidaciones-domiciliacion-bancaria.html).

| Modelo | Domiciliación si procede | Último día de presentación |
| --- | --- | --- |
| 111 | 15/01/2027 | 20/01/2027 |
| 115 | 15/01/2027 | 20/01/2027 |
| 130 | 27/01/2027 | 01/02/2027 |
| 131 | 27/01/2027 | 01/02/2027 |
| 303 | 27/01/2027 | 01/02/2027 |

## Vigencia y ubicación de los datos

- [Las reglas](frontend/src/hacienda/rules.ts) y [las ediciones anuales](frontend/src/hacienda/calendars.ts) se distribuyen con la aplicación. [Los plazos](frontend/src/hacienda/deadlines.ts) y [la lista ordenada](frontend/src/hacienda/calendar.ts) se calculan localmente.
- [Las respuestas y anotaciones](frontend/src/hacienda/records.ts) se guardan en el almacenamiento local de la aplicación con el identificador de perfil, el tipo y el ejercicio. Cada año tiene su revisión independiente. Las sugerencias contables se usan hasta guardar. Una vez guardadas, las respuestas permanecen estables aunque se modifique la configuración contable. Para cambiar las respuestas de un año con anotaciones se solicita confirmar su retirada. Se conservan intactos los demás ejercicios. El cuestionario describe un ejercicio, sin reconstruir automáticamente cambios de régimen a mitad del año.
- Las respuestas y anotaciones quedan fuera de la exportación JSON y de la sincronización. En un Mac nuevo hay que volver a configurarlas. La referencia del certificado se guarda aparte en `hacienda-identities` dentro de los datos locales de la aplicación. Al cambiar de equipo o si la identidad deja de existir, el usuario debe seleccionarla de nuevo.
- [Electron](desktop/mac/hacienda.mjs) comprueba la ventana, el origen, el desbloqueo, la vista y el perfil activo. Contrasta el perfil con la instancia de Go antes de usar el auxiliar y vuelve a comprobarlo al recibir el resultado. La ruta de lectura del perfil incorpora la cabecera de instancia que ya usan otras operaciones de escritorio. Los cambios de vista, bloqueo, perfil o identidad invalidan las comprobaciones anteriores. Los resultados y la confirmación personal de acceso son temporales.
- El auxiliar Swift mantiene el archivo, la contraseña y la clave privada fuera de React, Go, la base de datos, el asistente y las copias de Facturamas. Desvincular retira la referencia y conserva la identidad en el Llavero.

## Decisión sobre la identificación · 23 de diciembre de 2026

La guía de [Mis datos censales](https://sede.agenciatributaria.gob.es/Sede/ayuda/consultas-informaticas/otros-servicios-ayuda-tecnica/datos-censales.html) documenta un trámite interactivo. Pueden coincidir en la sesión el titular del medio de identificación y un contribuyente representado distinto. La guía de [verificación del certificado](https://sede.agenciatributaria.gob.es/Sede/ayuda/consultas-informaticas/firma-digital-sistema-clave-pin-tecnica/verificar-estado-certificado-electronico-fnmt.html) remite a la FNMT o a servicios de validación. El [cotejo de NIF de terceros](https://sede.agenciatributaria.gob.es/Sede/ayuda/consultas-informaticas/presentacion-declaraciones-ayuda-tecnica/modelo-030/comprobacion-nif-terceros-efectos-censales.html) identifica al sujeto de la consulta. Ninguno proporciona una prueba de qué identidad ha autenticado la AEAT para esta aplicación.

En las guías de [acceso a trámites](https://sede.agenciatributaria.gob.es/Sede/ayuda/consultas-informaticas/firma-digital-sistema-clave-pin-tecnica/tipos-acceso-tramites.html) y [servicios del SII](https://sede.agenciatributaria.gob.es/Sede/impuestos-tasas/iva/iva-libros-registro-iva-traves-aeat/preguntas-tecnicas-frecuentes.html) revisadas no se ha localizado una API general de solo lectura que devuelva inequívocamente la identidad del certificado presentado. No se llama a servicios de presentación, de prueba de declaraciones ni de consulta de libros para deducirlo.

Por ello, la prueba a petición del usuario separa el acceso local a la clave y la confianza de macOS, la conectividad HTTPS pública y la autenticación pendiente de comprobación manual. Se solicita únicamente la cabecera de la [portada oficial](https://sede.agenciatributaria.gob.es/Sede/inicio.html), sin credenciales, cookies ni redirecciones. Incluso una respuesta 200 deja pendiente la identificación. El navegador del sistema realiza su propia elección de identidad. Facturamas no observa esa sesión ni captura su contenido.

En **Configuración → Hacienda**, pulsa **Probar conexión con la AEAT**. Cada comprobación indica su hora y cómo continuar. Sigue **Abrir la sede para verificar el acceso**, elige expresamente la misma identidad y comprueba el contribuyente en **Área personal → Mis datos censales → Mis obligaciones**. Una coincidencia de NIF no acredita poderes de representación. La aplicación no genera, firma ni presenta declaraciones, ordena pagos o modifica el censo.

## Reproducir la validación en macOS

Usa el código que incluye esta implementación y las [herramientas y dependencias del proyecto](README.md#compilar-e-instalar-en-macos). Desde la raíz, los siguientes comandos compilan y prueban sin instalar la aplicación. Para las pruebas de integración de Go, configura `FACTURAMAS_TEST_MONGOD` con la ruta absoluta de un ejecutable de MongoDB. Las pruebas crean sus propias bases temporales. Si falta esa variable, Go omite las que requieren MongoDB.

```sh
npm run lint --prefix frontend
npm test --prefix frontend -- --run
(cd backend && go test -count=1 -mod=readonly ./...)
npm run build:desktop:mac --prefix desktop
npm run test:mac:hacienda --prefix desktop
FACTURAMAS_TEST_ASSISTANT="$PWD/desktop/bin/facturamas-assistant" npm run test:mac --prefix desktop
```

Para repetir la prueba de interfaz, usa una cuenta de macOS de prueba sin datos de producción. Genera el [paquete local](README.md#compilar-e-instalar-en-macos) y abre la aplicación de la carpeta de salida. Crea dos perfiles ficticios. En el autónomo prueba directa profesional y cambia la respuesta del 70 %, después revisa módulos. En la sociedad indica un cierre **06-30** y revisa el modelo 200. Marca operaciones con retención y alquileres trimestrales, guarda y verifica la tabla anterior en el perfil correspondiente. Registra una comprobación, cambia de ejercicio y de perfil y comprueba que la anotación solo figura en la fila original. Sigue el [procedimiento manual del Llavero](desktop/LLAVERO_HACIENDA.md#comprobación-manual-pendiente) solo con una identidad elegida expresamente para esa prueba.

### Resultado de esta revisión

| Alcance | Resultado |
| --- | --- |
| En el Mac | Compilación arm64 de React, Go y los dos auxiliares Swift. Paquete local con firma ad hoc y verificación de sus 20 binarios. Prueba de interfaz con Electron, MongoDB aislado y sociedad ficticia, sin credenciales reales. Guardado, filtros, consulta del 4T de 2026 y navegación hasta el panel del certificado en ventanas estrechas. |
| Actualización | En un entorno aislado, la 3.9.4 creó dos perfiles ficticios. La 4.0.0 conservó ambos perfiles y el intervalo de bloqueo. Se comprobó el respaldo automático con la base temporal, un PDF de ejemplo y el logotipo. |
| En Internet | Consulta de documentación oficial, comprobación de los 44 enlaces de la interfaz y conexión HTTPS pública con la sede desde la aplicación sin certificado. La identificación quedó pendiente. |
| Automatizado | Análisis estático y 701 pruebas de interfaz y lógica del frontend. Pruebas Go con MongoDB temporal. 89 pruebas de escritorio superadas, 33 opcionales del asistente omitidas. Pruebas nativas con PKCS#12 sintético y clave en memoria. |
| Simulado | Respuestas de confianza y denegación del Llavero, cancelación, cambio de equipo e identidad, respuesta tardía tras cambiar de perfil, red caída, tiempo agotado, rechazo HTTP, error TLS, redirección y respuesta pública sin autenticación. |
| Pendiente | Interacción con una identidad elegida por el usuario, autorización real del Llavero, verificación manual en la sede y prueba específica del importador en macOS 14. La revocación en tiempo real queda sin comprobar. La variante de Mac App Store no se ha firmado ni probado en su sandbox en esta revisión. |
