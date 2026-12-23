# Interfaz de Facturamas

La aplicación para macOS usa React, TypeScript y Vite. Sigue las instrucciones del [README principal](../README.md#compilar-e-instalar-en-macos) para compilar e instalar el escritorio completo.

## Desarrollo de la interfaz

Con Node.js 24 o posterior y la [API de desarrollo](../backend/README.md#desarrollo-independiente) en marcha, ejecuta desde la raíz lo siguiente.

```bash
npm ci --prefix frontend
npm run dev --prefix frontend
```

El entorno de desarrollo usa `http://localhost:5173` y consulta `http://localhost:3000/api` por defecto. Puedes ajustar `VITE_API_URL` en `frontend/.env.local`. Vite incorpora al cliente los valores con prefijo `VITE_`. Mantén las credenciales fuera de estas variables.

La compilación de escritorio usa la API local en el puerto 3001 y obtiene `VITE_APP_VERSION` de `desktop/package.json`. En desarrollo web, la versión procede de `frontend/package.json`. El aviso de actualización consulta `https://facturamas.es/version.json` por defecto y admite `VITE_VERSION_URL`. Ofrece el enlace HTTPS de macOS o la página de la publicación.

## Organización

| Ruta | Función |
| --- | --- |
| `src/App.tsx` y `src/workspace/` | Primer inicio, selección de perfil, pestañas, favoritos, navegación y atajos. |
| `src/pages/` | Facturas, presupuestos, programaciones, finanzas, agenda, configuración y copias. |
| [`src/hacienda/`](src/hacienda/) | Cuestionario por ejercicio, reglas y plazos, anotaciones manuales y panel de acceso al Llavero. Consulta la [guía de Hacienda de la 4.0.0](../HACIENDA.md). |
| `src/assistant/` | Estado del modelo local, validación de propuestas, lectura de justificantes, consultas por perfil, conciliación y redacción. |
| `src/components/` | Controles reutilizables y avisos. |
| `src/services/api.ts` | Cliente HTTP y cabecera de perfil activo. |
| `src/hooks/`, `src/utils/` y `src/types/` | Carga de datos, validaciones, cálculos, fechas y tipos. |
| `src/styles/` y `public/accent.css` | Estilos del espacio de trabajo y color compartido con la pantalla de bloqueo. |

## Seguridad del escritorio

La pestaña [Seguridad](src/pages/SecuritySettings.tsx) se muestra cuando Electron ofrece `window.invoicesDesktop.security`. Sus preferencias se aplican a todos los perfiles de la cuenta en ese Mac. La interfaz las consulta y guarda a través del [puente de escritorio](src/types/security.ts). El proceso principal [comprueba las credenciales y guarda los ajustes](../desktop/README.md#acceso-en-macos).

El formulario borra los campos de PIN y contraseña al ocultarse, al bloquear la aplicación y al enviar un cambio. Para probarlo con autorizaciones simuladas, ejecuta `npm test --prefix frontend -- --run src/pages/SecuritySettings.test.tsx` desde la raíz.

## Pago e identidad del perfil

Desde la 3.9.4, [Perfil y facturación](src/pages/Settings.tsx) separa **Pago** (IBAN) de **Identidad** (logotipo). El [selector de archivo](src/pages/ProfileLogo.tsx) muestra una miniatura mientras se edita el formulario. La selección queda en memoria hasta pulsar **Guardar configuración**. **Descartar cambios** vuelve a cargar los valores del perfil.

El [cliente de la API](src/services/api.ts) envía la configuración en una petición con el identificador del perfil. Para un archivo incluye `logoData` en Base64 y `logoUrl` vacío. Para una URL envía solo `logoUrl` como origen de la imagen. La API devuelve la referencia local en ambos casos. Consulta el [contrato de guardado](../backend/README.md#logotipo-del-perfil).

Ejecuta `npm test --prefix frontend -- --run src/pages/ProfileLogo.test.tsx` desde la raíz. Con un perfil ficticio, comprueba que al seleccionar una imagen y descartarla no se envía ningún `PUT`. Guarda después un archivo y vuelve al formulario. Cambia solo el IBAN y verifica que se conserva la miniatura.

## Gestión de datos por perfil

Desde la versión 3.9.3, [Configuración](src/pages/Settings.tsx) muestra **Eliminar datos** a todo el ancho bajo **Justificantes de gastos**, con acceso a **Copias de seguridad**. Se ha retirado la sincronización de clientes y contactos entre perfiles de la interfaz y de la API. Las fichas sincronizadas en versiones anteriores se conservan.

Cada acción abre un diálogo con el perfil y la categoría afectados. Antes de enviar la solicitud, la interfaz exige escribir exactamente `ELIMINAR` y pulsar el botón de la categoría correspondiente. **Cancelar** y **Esc** cierran el diálogo sin ejecutar el borrado. La API sigue rechazando el borrado de todas las facturas si la contabilidad está activa. Consulta la [guía de eliminación por perfil](../GUIA_RAPIDA.md#eliminar-datos-de-un-perfil).

## Justificantes de gastos

Desde la versión 3.9.2, [Gestión de datos](src/pages/DocumentSettings.tsx) muestra la ubicación de los justificantes del perfil activo cuando está disponible `window.invoicesDesktop.documents`. El [puente de Electron](src/types/documents.ts) ofrece el selector de carpetas de macOS y permite comprobar el destino en Finder. La interfaz guarda la revisión y la referencia de selección. El [proceso principal](../desktop/README.md#justificantes-de-gastos) controla las rutas y los permisos.

[Entrada manual](src/pages/FinancePage.tsx) y [digitalización con IA](src/assistant/ExpenseScanner.tsx) usan la [misma validación de adjuntos](src/utils/expenseAttachment.ts) para un PDF, PNG o JPEG de hasta 6 MiB. El archivo elegido queda en el borrador hasta confirmar el gasto. Si se cancela, se descarta. Si se edita sin elegir otro archivo, se conserva el adjunto del registro.

Tras guardar con un adjunto nuevo, la interfaz solicita la copia a Electron mediante los identificadores del perfil y del gasto. Si falla, **Reintentar copia** utiliza el registro ya creado. El listado permite descargar el documento desde la base de datos. En el entorno web de desarrollo solo se guarda el original en la API.

Para probar el formulario con destinos simulados y la selección de archivos desde la raíz, ejecuta `npm test --prefix frontend -- --run src/pages/DocumentSettings.test.tsx src/pages/ExpenseScanner.test.tsx`.

## Listados y formularios en pestañas

[ViewPane](src/workspace/ViewPane.tsx) asigna a cada pestaña su propia ruta. [RecordList](src/components/RecordList.tsx) comparte el buscador, la ordenación y las acciones de fila. [RecordForm](src/components/RecordForm.tsx) proporciona la cabecera y los controles de guardado y cancelación.

| Listado | Alta | Edición | Formulario |
| --- | --- | --- | --- |
| `/clients` | `/clients/new` | `/clients/:id/edit` | [AddressBookForm](src/pages/AddressBookForm.tsx) |
| `/contacts` | `/contacts/new` | `/contacts/:id/edit` | [AddressBookForm](src/pages/AddressBookForm.tsx) |
| `/invoice-schedules` | `/invoice-schedules/new` | `/invoice-schedules/:id/edit` | [InvoiceScheduleForm](src/pages/InvoiceScheduleForm.tsx) |

El editor consulta la ficha por identificador y desactiva la recarga automática del borrador. Si la lectura falla, muestra **Reintentar**. Al guardar, el [cliente HTTP](src/services/api.ts) registra la escritura y el listado se actualiza al volver a su pestaña. La búsqueda y el orden pertenecen a la pestaña del listado.

Para probar la navegación y la protección de borradores, ejecuta `npm test --prefix frontend -- --run src/pages/RecordNavigation.test.tsx src/workspace/tabs.test.ts` desde la raíz.

## Comprobaciones

```bash
npm run lint --prefix frontend
npm test --prefix frontend -- --run
npm run build --prefix frontend
```

Las pruebas de Vitest se guardan junto a los módulos. La compilación web produce `frontend/dist/`. El empaquetado de macOS genera una salida específica en `desktop/frontend-dist/`. Ambas carpetas son locales y están excluidas de Git.
