# Guía rápida de Facturamas para macOS

**Para un Mac con Apple Silicon y macOS 14 o posterior.** Las nuevas [publicaciones de GitHub](https://github.com/javiulacia/facturamas/releases) ofrecen código fuente. Si ya tienes `Facturamas.app` compilada, arrástrala a Aplicaciones y pasa al [primer inicio](#primer-inicio).

## Compilar e instalar

Necesitas Git, las herramientas de línea de comandos de Xcode, Node.js 24 o posterior con npm y Go 1.26 o posterior. Si te faltan las herramientas de Xcode, ejecuta `xcode-select --install`. La primera compilación requiere conexión a internet.

Guarda tus cambios y sal de Facturamas con **⌘Q** si está abierta. Desde Terminal, para obtener e instalar la versión 1.7.1, ejecuta lo siguiente.

```bash
git clone --branch v1.7.1 https://github.com/javiulacia/facturamas.git
cd facturamas
npm ci --prefix frontend
npm ci --prefix desktop
npm run install-app --prefix desktop
open /Applications/Facturamas.app
```

Si ya descargaste y descomprimiste las fuentes desde GitHub, abre en Terminal la carpeta que contiene `backend/`, `desktop/` y `frontend/`. Empieza por los comandos `npm ci`.

Para compilar sin instalar, sustituye los comandos de instalación y apertura por `npm run package:mac --prefix desktop`. Encontrarás la aplicación en `desktop/out/Facturamas-darwin-arm64/Facturamas.app`.

La firma local está pensada para tu Mac. Consulta las [instrucciones completas de compilación e instalación](README.md#compilar-e-instalar-en-macos) y el [proceso de distribución](desktop/README.md#firma-y-notarización).

## Primer inicio

1. Abre Facturamas desde Aplicaciones y autoriza el acceso con macOS.
2. En **Crea tu primer perfil**, selecciona **Sociedad** o **Autónomo**. Completa los datos de facturación y revisa la serie. Para recuperar un JSON, elige **Restaurar una copia** en esta misma pantalla.
3. Pulsa **Crear perfil**. En el resumen, selecciona **Añadir un cliente**, completa la ficha en la nueva pestaña y pulsa **Crear cliente**.
4. Abre **Nueva factura**, elige el cliente y añade conceptos, cantidades y precios. Revisa las fechas y los impuestos antes de emitirla.
5. En **Facturas**, busca un cliente para descargar sus PDF con **Descargar todas**.

Puedes añadir otro perfil desde la esquina inferior izquierda. La barra lateral se pliega con **⌘B**. Usa **⌘T** para abrir una pestaña, **⌘K** para buscar una vista y **⌃⌘L** para bloquear la aplicación.

## Trabajar con listados y fichas

En la barra lateral, elige una sección. Busca por texto o pulsa una cabecera de la tabla para ordenar. En ventanas estrechas, los registros se muestran como tarjetas.

| Sección | Abrir una ficha nueva | Qué puedes buscar |
| --- | --- | --- |
| [Clientes](https://github.com/javiulacia/facturamas/wiki/Agenda-y-finanzas) | **Nuevo cliente** | Nombre, NIF/CIF, dirección, localidad, código postal, país o correo. |
| [Contactos](https://github.com/javiulacia/facturamas/wiki/Agenda-y-finanzas) | **Nuevo contacto** | Nombre, empresa, cargo, teléfono o correo. |
| [Programaciones](https://github.com/javiulacia/facturamas/wiki/Presupuestos-y-programaciones) | **Nueva programación** o **Facturas → Programar** | Nombre de la programación, cliente, identificador fiscal, frecuencia o estado. |

Para editar una ficha, pulsa su nombre o el lápiz. El formulario se abre en otra pestaña. **Guardar cambios** actualiza la ficha y vuelve al listado. **Cancelar** pide confirmación si has hecho cambios. Si una ficha guardada no aparece, borra la búsqueda y comprueba el perfil activo.

**Antes de guardar una programación**, revisa la primera emisión, el intervalo y el total estimado. La emisión automática está marcada por defecto e incluye las fechas pendientes. Desmárcala si quieres guardar la programación en pausa.

## Guardar una copia y actualizar

En **Configuración → Copias de seguridad**, pulsa **Descargar copia del perfil**. Repite el proceso con cada perfil. Para copias automáticas, activa **Programar copias** si tienes iCloud Drive disponible, elige la carpeta, la frecuencia y la hora y guarda la programación.

La base de datos se guarda en `~/Library/Application Support/Facturamas/`. Cada actualización conserva los datos y la aplicación anterior. Para seguir el desarrollo desde `main`, consulta [cómo actualizar una instalación](README.md#actualizar-una-instalación).

## Si algo falla

| Síntoma | Qué comprobar |
| --- | --- |
| Terminal no encuentra `node`, `npm` o `go` | Comprueba los [requisitos del Mac](README.md#1-preparar-el-mac) y abre de nuevo Terminal tras instalar las herramientas. |
| El instalador pide cerrar la aplicación | Sal con **⌘Q**. Cerrar solo la ventana mantiene Facturamas en el Dock. |
| El instalador no puede intercambiar las dos versiones | Comprueba los permisos de Aplicaciones y que el proyecto esté en el mismo volumen. |
| Los servicios locales no arrancan | Comprueba que otra instancia no esté usando los puertos 5174, 3001 o 27027. Mantén intacta la carpeta de datos. |
