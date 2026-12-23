# Servicio de facturación

El escritorio de [Facturamas para macOS](../README.md) compila e inicia esta API de Go y Gin. Electron proporciona la sesión local, las rutas de archivos y la conexión a la base de datos. Para instalar el escritorio basta con seguir la [guía rápida](../GUIA_RAPIDA.md).

## Desarrollo independiente

Necesitas Go 1.26 o posterior y una instancia de MongoDB de desarrollo. Con MongoDB local en el puerto 27017, ejecuta desde la raíz del repositorio lo siguiente.

```bash
cd backend
go mod download
MONGODB_URI=mongodb://127.0.0.1:27017 DB_NAME=facturamas_dev go run ./cmd
```

La API estará en `http://127.0.0.1:3000/api` y el estado del servicio en `http://127.0.0.1:3000/health`. También puedes usar [Docker Compose](../README.md#desarrollo-web-opcional) para levantar todos los servicios. El nombre `mongo` de [.env.example](.env.example) corresponde a la red del contenedor. Fuera de Docker, apunta a tu instancia de desarrollo.

| Variable | Función |
| --- | --- |
| `MONGODB_URI` y `DB_NAME` | Servidor y base de datos de trabajo. |
| `SERVER_HOST` y `SERVER_PORT` | Dirección y puerto del servicio. |
| `CORS_ALLOWED_ORIGINS` | Orígenes de la interfaz de desarrollo separados por comas. |
| `PDF_OUTPUT_DIR` y `LOGO_STORAGE_DIR` | Carpetas de documentos y logotipos. |

Evita exponer el servicio web de desarrollo a otras redes. El escritorio utiliza una sesión propia y comprueba la instancia que responde. Los perfiles permiten separar la información de emisores de una misma cuenta local.

## Estructura y pruebas

El punto de entrada está en `cmd/`. En `internal/`, `handlers` recibe las peticiones, `services` aplica las reglas de negocio y `repositories` accede a MongoDB. Los contratos y modelos se definen en `domain`.

El servidor recalcula los importes y reserva cada número por perfil y serie de forma atómica. Si falla la inserción después de reservar un número, puede quedar un hueco. Para ejecutar la revisión del proyecto y las pruebas de integración con una base temporal, sigue [desarrollo y pruebas](../README.md#desarrollo-y-pruebas).

## API REST principal

La aplicación envía el perfil en `X-Profile-Id`. La exportación de una copia individual requiere esta cabecera. La exportación sin `scope` se conserva para consumidores antiguos y contiene todos los perfiles. Las importaciones individuales indican `scope=profile` y `profileId` en la URL.

Al arrancar sin perfiles, `GET /api/profiles` devuelve `[]`. La primera alta con `POST /api/profiles` crea el perfil predeterminado. Las altas posteriores conservan la selección existente.

### Perfiles y configuración

Desde la 4.0.0, en macOS la lectura de `GET /api/profiles/:id` devuelve también la cabecera de instancia local `X-Facturamas-Instance`. Electron la comprueba al validar el perfil activo para [Hacienda](../HACIENDA.md). La API no recibe el archivo del certificado, su contraseña ni la clave privada.

```text
GET    /api/profiles
POST   /api/profiles
GET    /api/profiles/:id
PUT    /api/profiles/:id
GET    /api/assets/logos/:filename
GET    /api/settings
PUT    /api/settings
GET    /api/settings/backup?scope=profile
POST   /api/settings/import-backup
POST   /api/settings/reset-invoices
POST   /api/settings/reset-clients
POST   /api/settings/reset-contacts
```

Los tres reinicios requieren `X-Profile-Id` y afectan únicamente al perfil indicado. El reinicio de facturas elimina también sus contadores por serie y está bloqueado mientras la contabilidad del perfil esté activa. Eliminar clientes conserva las facturas y eliminar contactos conserva los clientes.

### Logotipo del perfil

Desde la 3.9.4, `PUT /api/settings` admite una imagen en la misma petición que el resto de la configuración. Parte de `GET /api/settings` y envía el formulario completo para el mismo `X-Profile-Id`. La subida exige una sola cabecera con el identificador de un perfil existente.

| Operación | `logoUrl` | `logoData` |
| --- | --- | --- |
| Subir un archivo | Cadena vacía | Contenido en Base64 estándar sin el prefijo `data:`. |
| Descargar una imagen | URL pública directa HTTP o HTTPS | Omitir. |
| Conservar el logotipo al editar otros campos | Referencia local devuelta por la API para ese perfil | Omitir. |
| Quitar el logotipo | Cadena vacía | Omitir. |

El [servicio de logotipos](internal/services/logo_asset.go) comprueba el contenido tanto de los archivos como de las descargas. Admite PNG, JPEG y GIF de hasta 5 MiB, 16 megapíxeles y 8192 píxeles por lado. El límite de la petición es de 11 MiB para admitir la codificación en Base64. Los demás campos conservan el límite de 4 MiB.

El servicio guarda el original en `LOGO_STORAGE_DIR`. El perfil y la respuesta solo contienen la referencia `logoUrl` con la ruta `/api/assets/logos/…`. La [copia individual](internal/services/backup_logo.go) incluye el logotipo local disponible en `assets` con su huella SHA-256. Para probarlo con dos emisores ficticios, sigue la [prueba del logotipo](https://github.com/javiulacia/facturamas/wiki/Desarrollo-y-pruebas#probar-el-logotipo-en-la-394).

### Clientes y contactos

```text
GET    /api/clients
POST   /api/clients
GET    /api/clients/:id
PUT    /api/clients/:id
DELETE /api/clients/:id

GET    /api/contacts
POST   /api/contacts
GET    /api/contacts/:id
PUT    /api/contacts/:id
DELETE /api/contacts/:id
```

### Facturas

```text
GET    /api/invoices
POST   /api/invoices
POST   /api/invoices/download-zip
GET    /api/invoices/:id
PUT    /api/invoices/:id
DELETE /api/invoices/:id
POST   /api/invoices/:id/duplicate
GET    /api/invoices/:id/pdf
GET    /api/invoices/:id/pdf/download
```

### Informe de facturas

`GET /api/reports/invoices` exige una única cabecera `X-Profile-Id` con el identificador de un perfil existente. Consulta exclusivamente las facturas guardadas. Tanto el arranque del servicio como `GET /api/invoices` pueden procesar programaciones pendientes, por lo que las consultas del asistente usan esta ruta de solo lectura.

| Parámetro opcional | Criterio |
| --- | --- |
| `from`, `to` | Fechas de emisión en formato `AAAA-MM-DD`. Ambos extremos están incluidos. |
| `status` | `paid` para pagadas, `issued` para pendientes y `overdue` para pendientes con vencimiento anterior al día local de hoy. Las vencidas mantienen el estado `issued` en la respuesta. |
| `client` | Parte literal del nombre o NIF de la factura, hasta 250 caracteres. Se ignoran las diferencias entre mayúsculas y minúsculas. |
| `min` | Total de factura estrictamente superior al valor indicado en cada moneda. Usa un punto decimal y hasta dos decimales. |

Por ejemplo, `GET /api/reports/invoices?from=2026-01-01&to=2026-03-31&status=issued&min=300.50` muestra las facturas pendientes del primer trimestre de 2026 que superan 300,50 en su propia moneda. Un filtro desconocido, repetido o inválido devuelve HTTP 400. Un perfil inexistente devuelve HTTP 404.

La respuesta incluye siempre tres listas. Los cálculos se realizan en céntimos y los importes JSON se expresan en unidades de cada moneda, sin conversiones entre divisas.

- `items` ordena las facturas de más reciente a más antigua. Incluye `id`, `number`, `profileId`, `client` con `name` y `taxId`, `issueDate`, `dueDate` (cadena vacía si falta), `status`, `currency` y `grandTotal`.
- `totals` incluye `currency`, `count` y `amount` por moneda.
- `ranking` añade `client` y ordena por importe descendente dentro de cada moneda. Agrupa por NIF normalizado o, si falta, por identificador de cliente. Los documentos antiguos sin ambos datos se agrupan por nombre.

### Presupuestos

```text
GET    /api/budgets
POST   /api/budgets
GET    /api/budgets/:id
PUT    /api/budgets/:id
DELETE /api/budgets/:id
POST   /api/budgets/:id/duplicate
POST   /api/budgets/:id/convert-to-invoice
```

### Programaciones

```text
GET    /api/invoice-schedules
POST   /api/invoice-schedules
GET    /api/invoice-schedules/:id
PUT    /api/invoice-schedules/:id
DELETE /api/invoice-schedules/:id
POST   /api/invoice-schedules/:id/generate-due
```

Al consultar `GET /api/invoice-schedules`, el servicio procesa las emisiones pendientes del perfil antes de devolver la lista. Para editar una ficha concreta usa `GET /api/invoice-schedules/:id`. Al enviar la ficha completa por `PUT`, omite `nextRunDate` si la próxima emisión no ha cambiado en el formulario. Así se conserva la fecha que haya calculado el servidor mientras la pestaña estaba abierta.

### Finanzas

```text
GET    /api/expenses
POST   /api/expenses
PUT    /api/expenses/:id
DELETE /api/expenses/:id
GET    /api/expenses/:id/pdf
GET    /api/bank-movements
POST   /api/bank-movements
PUT    /api/bank-movements/:id
DELETE /api/bank-movements/:id
```

### Salud

```text
GET    /health
```
