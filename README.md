# Bank HTTP Platform

Monorepo con una librería HTTP independiente de frameworks (`@bank-http/core`), adaptadores para Angular (`@bank-http/angular`) y React (`@bank-http/react`), una API REST simulada y dos aplicaciones consumidoras.

## Paquetes

| Paquete                  | Descripción                                                              | Documentación                               |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------- |
| **`@bank-http/core`**    | Cliente REST agnóstico sin dependencias, manejo de errores y carga.      | [README](./packages/http-core/README.md)    |
| **`@bank-http/angular`** | Adaptador para Angular 20+ (DI funcional, Signals y modo _zoneless_).    | [README](./packages/http-angular/README.md) |
| **`@bank-http/react`**   | Adaptador para React 18/19 (Context y hooks con `useSyncExternalStore`). | [README](./packages/http-react/README.md)   |

## Ejecución local

```bash
pnpm install
pnpm run build:packages
```

| Aplicación                | Descripción                     | Comando                                 |
| ------------------------- | ------------------------------- | --------------------------------------- |
| **`@bank/mock-api`**      | API REST simulada (`:3001`)     | `pnpm --filter @bank/mock-api dev`      |
| **`@bank/accounts-app`**  | Consumidor Angular 22 (`:4200`) | `pnpm --filter @bank/accounts-app dev`  |
| **`@bank/movements-app`** | Consumidor React 19 (`:4300`)   | `pnpm --filter @bank/movements-app dev` |

## Documentación

| Documento                                                                          | Contenido                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Arquitectura](./docs/architecture.md)                                             | Capas, diagramas, estructura del monorepo y reglas de frontera.                                                                                                                                                                                                                                                                                                                     |
| [Requerimientos](./docs/requirements.md)                                           | Contratos del core, adaptadores, API simulada, consumidores y pruebas.                                                                                                                                                                                                                                                                                                              |
| [ADRs](./docs/adr/)                                                                | [001 Core y Adaptadores](./docs/adr/001-headless-core-and-adapters.md) · [002 Fetch y Resiliencia](./docs/adr/002-fetch-transport-and-resilience.md) · [003 Versionamiento](./docs/adr/003-versioning-and-evolution.md) · [004 Seguridad](./docs/adr/004-security-boundaries-and-banking-hardening.md) · [005 Adaptador Angular](./docs/adr/005-angular-adapter-signals-and-di.md). |
| [CI/CD](./.github/workflows/ci.yml)                                                | Workflow reutilizable [Verify](./.github/workflows/verify.yml) (`typecheck`, `test`, `build`, `publint`, `attw`) compartido por [CI](./.github/workflows/ci.yml) y [Release](./.github/workflows/release.yml).                                                                                                                                                                      |
| [Enunciado del caso técnico](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md) | Especificación del caso técnico.                                                                                                                                                                                                                                                                                                                                                    |
