# Bank HTTP Platform

Monorepo con una librería HTTP independiente de frameworks (`@bank-http/core`), adaptadores para Angular (`@bank-http/angular`) y React (`@bank-http/react`), una API REST simulada y dos aplicaciones consumidoras.

## Paquetes

| Paquete                  | Descripción                                                              | Quick Start                                 | Guía completa                                                   | npm                                                                                      |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **`@bank-http/core`**    | Cliente REST agnóstico sin dependencias, manejo de errores y carga.      | [README](./packages/http-core/README.md)    | [docs/frameworks/core/](./docs/frameworks/core/README.md)       | [npmjs.com/package/@bank-http/core](https://www.npmjs.com/package/@bank-http/core)       |
| **`@bank-http/angular`** | Adaptador para Angular 20+ (DI funcional, Signals y modo _zoneless_).    | [README](./packages/http-angular/README.md) | [docs/frameworks/angular/](./docs/frameworks/angular/README.md) | [npmjs.com/package/@bank-http/angular](https://www.npmjs.com/package/@bank-http/angular) |
| **`@bank-http/react`**   | Adaptador para React 18/19 (Context y hooks con `useSyncExternalStore`). | [README](./packages/http-react/README.md)   | [docs/frameworks/react/](./docs/frameworks/react/README.md)     | [npmjs.com/package/@bank-http/react](https://www.npmjs.com/package/@bank-http/react)     |

## Ejecución rápida

Requiere Node.js `>= 22` y `pnpm >= 12`:

```bash
pnpm install
pnpm build:packages
pnpm exec nx run-many -t dev
```

Levanta la API simulada (`http://localhost:3001/api`), Cuentas en Angular (`http://localhost:4200`) y Movimientos en React (`http://localhost:4300`). Para ejecutar servicios por separado, probar `?delay=`/`?fail=` o correr las pruebas (`pnpm test`, `pnpm test:ci`), ver la [guía de demostración](./docs/getting-started.md).

## Decisiones arquitectónicas

- **Headless Core + Framework Adapters ([ADR-001](./docs/adr/001-headless-core-and-adapters.md)):** `@bank-http/core` no tiene dependencias de UI; `@bank-http/angular` y `@bank-http/react` conectan sus primitivas a Signals/DI y `useSyncExternalStore`.
- **Transporte `fetch` nativo y resiliencia conservadora ([ADR-002](./docs/adr/002-fetch-transport-and-resilience.md)):** interfaz `HttpTransport` intercambiable, errores normalizados en `HttpError`, `LoadingManager` por conteo de concurrencia y reintentos idempotentes sin reintentar `POST` por defecto.
- **Fronteras de seguridad bancaria ([ADR-004](./docs/adr/004-security-boundaries-and-banking-hardening.md)):** validación WHATWG de URLs y `allowedOrigins`, sanitización de mensajes de error, aislamiento de sesión con `clear()` y cero acceso directo a `localStorage`/`document.cookie` en el core.

## Versionamiento y evolución

- **SemVer sincronizado (`fixed`):** gestionado con `nx release` y Conventional Commits (`commitlint` + `lefthook`), publicado en `npmjs.org` vía OIDC Trusted Publishing (`release.yml`).
- **API pública encapsulada:** `"exports"` explícitos y `"sideEffects": false` validados en CI con `publint --strict` y `attw --pack`, permitiendo refactorizaciones internas sin romper consumidores.
- **Evolución compatible ([ADR-003](./docs/adr/003-versioning-and-evolution.md)):** cambios aditivos opcionales en `minor` y política de `@deprecated` previa a cualquier cambio `major`.

## Documentación

| Documento                                                                          | Contenido                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Guías por framework](./docs/frameworks/)                                          | Guías modulares de interceptores, error mappers, error handlers, servicios/parseo con Standard Schema, estado reactivo y testing para [Core](./docs/frameworks/core/README.md), [Angular](./docs/frameworks/angular/README.md) y [React](./docs/frameworks/react/README.md).                            |
| [Guía de demostración](./docs/getting-started.md)                                  | Cómo levantar en local la API simulada, las dos aplicaciones (Angular y React), probar los flujos y correr las pruebas.                                                                                                                                                                                 |
| [Arquitectura](./docs/architecture.md)                                             | Capas, diagramas, estructura del monorepo y reglas de frontera.                                                                                                                                                                                                                                         |
| [Requerimientos](./docs/requirements.md)                                           | Requerimientos funcionales, no funcionales, entregables y alcance del caso técnico.                                                                                                                                                                                                                     |
| [ADRs](./docs/adr/)                                                                | [001 Core y Adaptadores](./docs/adr/001-headless-core-and-adapters.md) · [002 Fetch y Resiliencia](./docs/adr/002-fetch-transport-and-resilience.md) · [003 Versionamiento](./docs/adr/003-versioning-and-evolution.md) · [004 Seguridad](./docs/adr/004-security-boundaries-and-banking-hardening.md). |
| [CI/CD](./.github/workflows/ci.yml)                                                | Workflow reutilizable [Verify](./.github/workflows/verify.yml) (`typecheck`, `test`, `build`, `publint`, `attw`) compartido por [CI](./.github/workflows/ci.yml) y [Release](./.github/workflows/release.yml).                                                                                          |
| [Enunciado del caso técnico](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md) | Especificación del caso técnico.                                                                                                                                                                                                                                                                        |
