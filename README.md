# Bank HTTP Platform

![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-12-F69220?style=flat&logo=pnpm&logoColor=white)
![Angular](https://img.shields.io/badge/Angular-20%2B-DD0031?style=flat&logo=angular&logoColor=white)
![React](https://img.shields.io/badge/React-18%2B-61DAFB?style=flat&logo=react&logoColor=black)
![Vitest](https://img.shields.io/badge/Vitest-356%20tests-6E9F18?style=flat&logo=vitest&logoColor=white)
![Oxc](https://img.shields.io/badge/Oxc-oxlint%20%2B%20oxfmt-181717?style=flat)
![CI](https://github.com/gacc94/bank-http-platform/actions/workflows/ci.yml/badge.svg)

> **Una sola plataforma HTTP bancaria. Cero dependencias en el núcleo. Adopción en menos de 1 minuto en Angular, React o TypeScript puro.**

**Bank HTTP Platform** estandariza el consumo de servicios REST, resiliencia, manejo centralizado de errores y estados de carga en múltiples equipos Frontend sin acoplar la lógica a ningún framework.

---

## ¿Qué problema resuelve?

| Sin plataforma compartida                                                           | Con Bank HTTP Platform                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cada squad reescribe `fetch` / `HttpClient`, headers, timeouts y manejo de errores. | **Un solo núcleo (`@bank/http-core`, 0 deps)** compartido entre todos los equipos.                                                                                              |
| Reintentos improvisados que pueden duplicar operaciones `POST` bancarias.           | **Retry seguro por defecto** (`GET`/`PUT`/`DELETE`, _full jitter_, `Retry-After`, `408`/`429`/`502`/`503`/`504`, `deadlineMs` y `Idempotency-Key` automático en `POST` opt-in). |
| Errores crudos distintos en cada app (`TypeError`, HTML 502, RFC 7807).             | **Taxonomía única `HttpError`** con `code`, `status`, `correlationId`, `retryable` y `details`.                                                                                 |
| Lógica duplicada para barras de carga y cancelaciones al desmontar vistas.          | **`LoadingManager` global/por ruta** + adaptadores idiomáticos listos para Angular Signals y React Hooks.                                                                       |

---

## Elige tu paquete y empieza en 30 segundos

| Paquete                  | Para qué stack                                                    | Guía de adopción                                                    |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| **`@bank/http-core`**    | Vanilla TS, Vue, Web Components, Node/SSR o integraciones propias | [README de `@bank/http-core`](./packages/http-core/README.md)       |
| **`@bank/http-angular`** | Angular 20+ (_standalone_, DI funcional, Signals, _zoneless_)     | [README de `@bank/http-angular`](./packages/http-angular/README.md) |
| **`@bank/http-react`**   | React 18 / 19 (Context, `useSyncExternalStore`, `StrictMode`)     | [README de `@bank/http-react`](./packages/http-react/README.md)     |

### Así de simple se consume en cada stack

**TypeScript puro (`@bank/http-core`)**

```ts
import { createApiClient } from '@bank/http-core';

const api = createApiClient({ baseUrl: '/api', retry: { maxAttempts: 2 } });
const { data } = await api.get<Account[]>('/accounts');
```

**Angular (`@bank/http-angular`)**

```ts
// app.config.ts
provideHttpPlatform({ baseUrl: '/api' }, withHttpRetry({ maxAttempts: 2 }));

// accounts.repository.ts
const api = injectApiClient();
const { data } = await api.get<Account[]>('/accounts');
```

**React (`@bank/http-react`)**

```tsx
// App.tsx
<HttpPlatformProvider config={{ baseUrl: '/api', retry: { maxAttempts: 2 } }}>
    <MovementsApp />
</HttpPlatformProvider>;

// Dentro del árbol
const api = useApiClient();
const { data } = await api.get<Movement[]>('/movements');
```

---

## Probar el monorepo en local

Requisitos: **Node.js `>= 22`** (`.nvmrc` fijado en `24`) y **pnpm `12+`**.

### 1. Instalar y compilar los paquetes

```bash
pnpm install
pnpm run build:packages
```

### 2. Levantar la API simulada y las dos apps consumidoras

Abre 3 terminales y ejecuta un comando en cada una:

**Terminal 1 — API bancaria simulada (Express 5 en `http://localhost:3001`)**

```bash
pnpm --filter @bank/mock-api dev
```

**Terminal 2 — Consumidor A: Cuentas (Angular 22 en `http://localhost:4200`)**

```bash
pnpm --filter @bank/accounts-app dev
```

**Terminal 3 — Consumidor B: Movimientos (React 19 en `http://localhost:4300`)**

```bash
pnpm --filter @bank/movements-app dev
```

En ambas apps puedes probar en vivo la barra de simulación de red (**Normal**, **Latencia 1.2s**, **Error 503 con retry automático** y **Error 401 con observador global**), además de operaciones `GET`, `POST`, `PUT` y `DELETE` sobre cuentas y movimientos.

---

## Scripts de calidad, pruebas y empaquetado

**Verificación completa del workspace (formato, lint, typecheck, 356 tests, build y validación de exports)**

```bash
pnpm run format:check && pnpm run test:ci
```

**Generar y auditar los paquetes distribuibles (`.tgz`) en `dist-packages/`**

```bash
pnpm run build:packages && pnpm run pack:packages
```

**Simular release SemVer (versionado + changelog vía Nx Release)**

```bash
pnpm run release:dry
```

### Qué valida automáticamente el pipeline CI/CD

- **[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)**: ejecuta `format:check`, `oxlint` (incluyendo fronteras arquitectónicas), `tsc --noEmit`, pruebas unitarias AAA + integración MSW/Express/apps, `publint --strict`, `@arethetypeswrong/cli` y empaquetado auditado `.tgz` (`distributable-packages`).
- **[`.github/workflows/release.yml`](./.github/workflows/release.yml)**: versionado SemVer basado en Conventional Commits vía `nx release`, revalidación de exports y generación de GitHub Release con los tarballs `.tgz`.

---

## Arquitectura, decisiones (ADRs) y estrategia de evolución

| Documento                                                                                                | Contenido                                                                            |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [Arquitectura y estructura](./docs/architecture.md)                                                      | Capas, diagramas Mermaid, estructura del monorepo, fronteras hexagonales y patrones. |
| [Requerimientos y criterios](./docs/requirements.md)                                                     | Contratos del core, adaptadores, API simulada, consumidores, pruebas y CI/CD.        |
| [ADR-001 — Headless Core + Thin Adapters](./docs/adr/001-headless-core-and-adapters.md)                  | Por qué el núcleo tiene 0 dependencias y cómo crecen los adaptadores.                |
| [ADR-002 — Transporte Fetch, Errores y Resiliencia](./docs/adr/002-fetch-transport-and-resilience.md)    | Taxonomía `HttpError`, timeouts, cancelación y política bancaria de reintentos.      |
| [ADR-003 — Versionamiento SemVer y Compatibilidad](./docs/adr/003-versioning-and-evolution.md)           | Estrategia de evolución sin breaking changes, deprecaciones y contratos públicos.    |
| [ADR-004 — Fronteras de Seguridad Bancaria](./docs/adr/004-security-boundaries-and-banking-hardening.md) | `HttpOnly` cookies, correlación, aislamiento por instancia y limpieza en logout.     |
| [ADR-005 — Adaptador Angular (Signals y DI)](./docs/adr/005-angular-adapter-signals-and-di.md)           | Integración idiomática con Angular 20+ _standalone_ y _zoneless_.                    |
| [Enunciado del caso técnico](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md)                       | Especificación original del desafío.                                                 |
