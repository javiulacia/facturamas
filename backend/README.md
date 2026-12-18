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
POST   /api/settings/sync-profiles
POST   /api/settings/reset-invoices
POST   /api/settings/reset-clients
POST   /api/settings/reset-contacts
```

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
