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
| `src/pages/` | Facturas, presupuestos, finanzas, agenda, configuración y copias. |
| `src/components/` | Controles reutilizables y avisos. |
| `src/services/api.ts` | Cliente HTTP y cabecera de perfil activo. |
| `src/hooks/`, `src/utils/` y `src/types/` | Carga de datos, validaciones, cálculos, fechas y tipos. |
| `src/styles/` y `public/accent.css` | Estilos del espacio de trabajo y color compartido con la pantalla de bloqueo. |

## Comprobaciones

```bash
npm run lint --prefix frontend
npm test --prefix frontend -- --run
npm run build --prefix frontend
```

Las pruebas de Vitest se guardan junto a los módulos. La compilación web produce `frontend/dist/`. El empaquetado de macOS genera una salida específica en `desktop/frontend-dist/`. Ambas carpetas son locales y están excluidas de Git.
