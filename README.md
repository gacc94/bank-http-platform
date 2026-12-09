# Bank HTTP Platform

![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-12-F69220?style=flat&logo=pnpm&logoColor=white)
![Angular](https://img.shields.io/badge/Angular-20%2B-DD0031?style=flat&logo=angular&logoColor=white)
![React](https://img.shields.io/badge/React-18%2B-61DAFB?style=flat&logo=react&logoColor=black)
![Vitest](https://img.shields.io/badge/Vitest-368%20tests-6E9F18?style=flat&logo=vitest&logoColor=white)
![Oxc](https://img.shields.io/badge/Oxc-oxlint%20%2B%20oxfmt-181717?style=flat)
![CI](https://github.com/gacc94/bank-http-platform/actions/workflows/ci.yml/badge.svg)

> **Una sola plataforma HTTP bancaria. Cero dependencias en el núcleo. Adopción inmediata en Angular, React o TypeScript puro.**

Librería reutilizable e independiente de frameworks que estandariza el consumo REST, la resiliencia bancaria (_full jitter_, `Retry-After`, `deadlineMs`, `Idempotency-Key`), la taxonomía única de errores (`HttpError`) y los estados de carga, validada con dos consumidores hexagonales independientes y pipeline CI/CD completo.

## Paquetes

| Paquete                  | Enfoque                                                                                            | Documentación                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **`@bank/http-core`**    | Núcleo agnóstico (`0 deps`): REST tipado, `parse`, interceptores, resiliencia y estado observable. | [Guía de uso](./packages/http-core/README.md)    |
| **`@bank/http-angular`** | Adaptador delgado para Angular 20+ (_standalone_, DI funcional, Signals, _zoneless_).              | [Guía de uso](./packages/http-angular/README.md) |
| **`@bank/http-react`**   | Adaptador delgado para React 18/19 (Context, `useSyncExternalStore`, `StrictMode`).                | [Guía de uso](./packages/http-react/README.md)   |

## Consumidores y API simulada

| Aplicación                | Stack                            | Arranque local (`pnpm install && pnpm run build:packages`) |
| ------------------------- | -------------------------------- | ---------------------------------------------------------- |
| **`@bank/mock-api`**      | Express 5 (`:3001`)              | `pnpm --filter @bank/mock-api dev`                         |
| **`@bank/accounts-app`**  | Angular 22 · Hexagonal (`:4200`) | `pnpm --filter @bank/accounts-app dev`                     |
| **`@bank/movements-app`** | React 19 · Hexagonal (`:4300`)   | `pnpm --filter @bank/movements-app dev`                    |

## Documentación técnica

| Documento                                                                          | Qué encontrarás                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Arquitectura y estructura](./docs/architecture.md)                                | Capas, diagramas Mermaid, estructura del monorepo, reglas de frontera y patrones aplicados.                                                                                                                                                                                                                                                                                                      |
| [Requerimientos y criterios](./docs/requirements.md)                               | Contratos del core, adaptadores, API simulada, consumidores, pruebas, CI/CD y alcance.                                                                                                                                                                                                                                                                                                           |
| [Decisiones arquitectónicas (ADRs)](./docs/adr/)                                   | [001 Core + Adaptadores](./docs/adr/001-headless-core-and-adapters.md) · [002 Fetch y Resiliencia](./docs/adr/002-fetch-transport-and-resilience.md) · [003 SemVer y Evolución](./docs/adr/003-versioning-and-evolution.md) · [004 Seguridad Bancaria](./docs/adr/004-security-boundaries-and-banking-hardening.md) · [005 Adaptador Angular](./docs/adr/005-angular-adapter-signals-and-di.md). |
| [Pipeline CI/CD](./.github/workflows/ci.yml)                                       | Verificación automática (`format`, `lint`, `typecheck`, 368 tests, `publint`, `attw`) y empaquetado `.tgz` + [Release](./.github/workflows/release.yml).                                                                                                                                                                                                                                         |
| [Enunciado del caso técnico](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md) | Especificación original del desafío.                                                                                                                                                                                                                                                                                                                                                             |
