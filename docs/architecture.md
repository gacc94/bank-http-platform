# Arquitectura Base — Bank HTTP Platform

La plataforma adopta el patrón **Headless Core + Framework Adapters**: toda la lógica HTTP, resiliencia, manejo de errores y gestión de estado asíncrono vive en un único núcleo agnóstico (`@bank-http/core`), mientras que los adaptadores (`@bank-http/angular` y `@bank-http/react`) conectan sus primitivas reactivas al ecosistema de cada framework.

## 1. Arquitectura de capas y dependencias

```mermaid
flowchart TD
    subgraph Consumers["Consumidores Independientes (apps/*)"]
        A["apps/accounts-app (Angular + Signals)"]
        B["apps/movements-app (React + Vite)"]
    end

    subgraph Adapters["Framework Adapters (packages/*)"]
        ANG["@bank-http/angular (Signals + DI + DestroyRef)"]
        REA["@bank-http/react (Hooks + useSyncExternalStore)"]
    end

    subgraph Core["Núcleo Agnóstico — 0 dependencias de UI (packages/http-core)"]
        CORE["@bank-http/core (ApiClient, PlatformClient, Resource, Mutation, LoadingManager)"]
    end

    subgraph Infra["Transporte y Servicios Simulados"]
        FETCH["FetchTransport (fetch nativo + AbortController)"]
        MOCK["apps/mock-api (REST API simulada)"]
    end

    A --> ANG
    B --> REA
    ANG --> CORE
    REA --> CORE
    CORE --> FETCH
    FETCH --> MOCK
```

### Reglas de frontera (validadas automáticamente con `oxlint`)

| Paquete / Capa           | Puede importar                                                              | Prohibido importar                                    |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------- |
| **`@bank-http/core`**    | Solo TypeScript / Web APIs estándar (`fetch`, `AbortController`, `Headers`) | `@angular/*`, `react`, `react-dom`, `vue`             |
| **`@bank-http/angular`** | `@bank-http/core` (`dependencies`), `@angular/core` (`peerDependencies`)    | `react`, `react-dom`, `vue`                           |
| **`@bank-http/react`**   | `@bank-http/core` (`dependencies`), `react` (`peerDependencies`)            | `@angular/*`, `vue`                                   |
| **`apps/*`**             | Solo su adaptador (`@bank-http/angular` o `@bank-http/react`)               | `@bank-http/core`, `packages/*/src`, otros frameworks |

> Cada consumidor declara el paquete como dependencia real del workspace (`workspace:*`), consumiendo el bundle compilado (`dist/` y `exports`), nunca archivos fuente internos.

---

## 2. Arquitectura interna de `@bank-http/core`

El core se divide en dos subcapas cohesionadas: **`http/`** (transporte, pipeline, resiliencia y errores — utilizada directamente por las apps consumidoras) y **`state/`** (capa reactiva opcional con caché, deduplicación e invalidación sobre `Subscribable`).

```mermaid
flowchart LR
    subgraph StateLayer["Subcapa state/ (Opcional — Observer Push/Pull)"]
        PC["PlatformClient (cache, invalidate, clear)"]
        RES["Resource<T> (dedupe, cancel, snapshot)"]
        PRV["ParsedResourceView<T> (vistas parse)"]
        MUT["Mutation<TVars, TData> (mutateAsync, invalidate)"]
        SUB["Subscribable (subscribe / notify)"]
        RES -.-> SUB
        MUT -.-> SUB
        PC --> RES
        PC --> PRV
        PC --> MUT
        PRV --> RES
    end

    subgraph HttpLayer["Subcapa http/ (Ports & Adapters + Pipeline)"]
        API["ApiClient (get, post, put, patch, delete)"]
        LOAD["LoadingManager (global + por ruta)"]
        PIPE["Interceptor Pipeline (req, next)"]
        RSL["Resilience (Timeout + Retry idempotente)"]
        PARSE["Parser (Standard Schema v1 / fn)"]
        PORT["HttpTransport (Port)"]
        FT["FetchTransport (fetch + AbortController)"]
        ERR["Errors (HttpError + errorMapper + onError)"]

        LOAD -.-> SUB
        API --> LOAD
        API --> PIPE
        API --> PARSE
        API --> ERR
        PIPE --> RSL
        RSL --> PORT
        PORT --> FT
        FT --> ERR
        RSL --> ERR
    end

    PC --> API
```

---

## 3. Flujo de una petición y ciclo de estados (apps consumidoras)

Tanto `apps/accounts-app` (Angular) como `apps/movements-app` (React) consumen el cliente base (`injectApiClient()` / `useApiClient()`) y el estado global de carga (`injectHttpLoading()` / `useHttpLoading()`) dentro de una arquitectura hexagonal (**UI → Caso de uso → Puerto/Repositorio → `ApiClient`**), sin utilizar la subcapa opcional `state/`.

### Secuencia real de lectura (`GET`) y escritura (`POST`)

```mermaid
sequenceDiagram
    participant UI as UI / Página (Angular o React)
    participant UC as Caso de uso (application/)
    participant REPO as Repositorio HTTP (infrastructure/)
    participant API as ApiClient + Interceptores (@bank-http/core)
    participant TR as FetchTransport -> mock-api

    Note over UI,TR: Lectura (GET /accounts o GET /movements) con parse en pipeline y loading global
    UI->>UC: execute(filter, abortController.signal)
    UC->>REPO: findAll(filter, signal) / listMovements(filter, signal)
    REPO->>API: get(path, { params, signal, parse })
    API->>API: LoadingManager.start(routeKey)
    API-->>UI: notify() -> injectHttpLoading() / useHttpLoading() = true
    API->>TR: simulationInterceptor -> executeWithRetry -> send(NormalizedRequest)
    TR-->>API: RawResponse (200 OK)
    API->>API: parse (Valibot Standard Schema) + LoadingManager.stop(routeKey)
    API-->>UI: notify() -> isGlobalLoading = false
    API-->>REPO: HttpResponse<T[]>
    REPO-->>UC: T[] (dominio validado)
    UC-->>UI: Actualiza signal() / useState()

    Note over UI,TR: Escritura (POST /movements sin retry automático; PUT /accounts/:id y DELETE sí son idempotentes)
    UI->>UC: registerMovement.execute(input)
    UC->>REPO: createMovement(input)
    REPO->>API: post("/movements", input, { parse: movementSchema })
    API->>TR: simulationInterceptor -> sin retry en POST -> send(POST)
    alt 201 Created
        TR-->>API: RawResponse (201)
        API-->>REPO: HttpResponse<Movement> (parseado)
        REPO-->>UC: Movement
        UC-->>UI: Muestra confirmación y refresca listado
    else Error HTTP / Timeout / Red
        TR-->>API: Fallo normalizado a HttpError
        API->>API: bankingErrorMapper -> telemetryErrorHandler (onError)
        API-->>UI: Rechaza con HttpError (code, message, correlationId)
    end
```

### Ciclo de estados de una petición en la UI y `ApiClient`

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> loading: UI crea AbortController y ejecuta Caso de Uso (LoadingManager.start)
    loading --> loading: Retry automático solo en idempotentes (GET/PUT/DELETE)
    loading --> success: 2xx + parse válido (LoadingManager.stop, actualiza signal/state)
    loading --> error: HttpError tras errorMapper y onError (LoadingManager.stop)
    loading --> aborted: AbortController.abort() en unmount o cambio de filtros (sin onError)
    error --> loading: Reintento manual desde la UI
    success --> loading: Cambio de filtros o refresco tras POST/PUT
    aborted --> [*]
```

> **Nota:** La subcapa opcional `state/` (`PlatformClient`, `Resource`, `Mutation`, `injectResource`, `useResource`) está implementada y testeada en los paquetes para equipos que requieran caché compartida e invalidación automática por prefijo; las apps demo usan `ApiClient` + arquitectura hexagonal directamente.

---

## 4. Estructura de carpetas del monorepo

```text
bank-http-platform/
├── .github/
│   ├── actions/setup/action.yml            # Composite action: pnpm + Node (.nvmrc) + frozen install
│   └── workflows/
│       ├── verify.yml                      # Workflow reutilizable: typecheck, test, build, publint/attw y auditoría de tarballs
│       ├── ci.yml                          # Validación en PR (Nx affected) y push a main
│       └── release.yml                     # Versionamiento SemVer (Nx Release) y publicación OIDC con Provenance a npmjs.org
├── docs/
│   ├── Caso_Tecnico_Frontend_Platform_Engineering.md
│   ├── getting-started.md                  # Ejecución local y flujos de demostración
│   ├── architecture.md                     # Este documento
│   ├── requirements.md                     # Requerimientos funcionales, técnicos y criterios de aceptación
│   ├── frameworks/                         # Guías modulares por tecnología (Core, Angular, React)
│   └── adr/                                # Architecture Decision Records (ADRs)
│       ├── 001-headless-core-and-adapters.md
│       ├── 002-fetch-transport-and-resilience.md
│       ├── 003-versioning-and-evolution.md
│       └── 004-security-boundaries-and-banking-hardening.md
├── packages/
│   ├── http-core/                          # @bank-http/core (0 deps de UI, núcleo agnóstico)
│   │   ├── src/
│   │   │   ├── primitives/
│   │   │   │   └── subscribable.ts         # Primitiva Observer Push/Pull + ExternalStore (0 imports internos)
│   │   │   ├── utils/
│   │   │   │   ├── abort.ts                # combineAbortSignals con limpieza sin fugas
│   │   │   │   ├── crypto.ts               # tryGenerateCryptoUuid sobre Web Crypto CSPRNG
│   │   │   │   ├── headers.ts              # mergeHeaders, getHeaderCaseInsensitive, hasHeaderCaseInsensitive
│   │   │   │   ├── timers.ts               # isValidTimerMs (límite seguro 32-bit de setTimeout)
│   │   │   │   └── url.ts                  # normalizeRoutePath, buildRequestUrl, encodePath, sanitizeUrlForTelemetry
│   │   │   ├── http/
│   │   │   │   ├── api-client.ts           # ApiClient (get, post, put, patch, delete, isApiClient, parse, deadlineMs)
│   │   │   │   ├── errors/                 # HttpError, clasificación, RFC 7807 Problem Details, sanitización y toJSON
│   │   │   │   ├── interceptors.ts         # Pipeline middleware (req, next)
│   │   │   │   ├── loading-manager.ts      # Estado de carga global y por ruta (ReadonlyLoadingState + Subscribable)
│   │   │   │   ├── parser.ts               # Standard Schema v1 (Valibot/Zod/ArkType) + funciones síncronas
│   │   │   │   ├── resilience.ts           # Timeout, Retry-After, retry idempotente y withUnknownOutcomeSafety
│   │   │   │   ├── status.ts               # Clasificación de códigos HTTP y semántica de reintento
│   │   │   │   ├── transport.ts            # Puerto HttpTransport + FetchTransport
│   │   │   │   └── types.ts                # Contratos públicos HTTP
│   │   │   ├── state/
│   │   │   │   ├── key.ts                  # ResourceRequest, hash determinista, isInactiveResourceInput y claves
│   │   │   │   ├── parsed-resource-view.ts # ParsedResourceView<T> (vistas memoizadas por parser)
│   │   │   │   ├── resource.ts             # Resource<T> (máquina de estados, dedupe, cancelación)
│   │   │   │   ├── mutation.ts             # Mutation<TVars, TData> (mutateAsync, invalidación)
│   │   │   │   └── platform-client.ts      # PlatformClient (cache, GC, vistas parse, invalidate, clear)
│   │   │   └── index.ts                    # Superficie pública controlada
│   │   ├── tests/
│   │   │   ├── unit/                       # Pruebas unitarias aisladas (MockTransport)
│   │   │   └── integration/                # Flujos completos contra MSW (msw/node)
│   │   └── package.json
│   ├── http-angular/                       # @bank-http/angular (peer: @angular/core >=20 <23, dep: @bank-http/core)
│   │   ├── schematics/ng-add/              # Schematic oficial `ng add @bank-http/angular`
│   │   ├── src/
│   │   │   ├── tokens.ts                   # HTTP_PLATFORM_CLIENT, injectPlatformClient, injectApiClient
│   │   │   ├── features.ts                 # withHttpInterceptors, withHttpRetry, withHttpErrorMapper, withHttpErrorHandler
│   │   │   ├── provide.ts                  # provideHttpPlatform(config | instance | factory, ...features)
│   │   │   ├── inject-loading.ts           # injectHttpLoading (Signal<boolean> global con delayMs opcional)
│   │   │   ├── inject-resource.ts          # injectResource -> HttpResourceRef (hash computed, PendingTasks SSR)
│   │   │   ├── inject-mutation.ts          # injectMutation -> HttpMutationRef (mutate + mutateAsync + invalidates)
│   │   │   └── index.ts                    # Barrel público con re-exports curados del core
│   │   ├── tests/unit/                     # Tests con TestBed zoneless y SchematicTestRunner
│   │   └── package.json
│   └── http-react/                         # @bank-http/react (peer: react >=18, dep: @bank-http/core)
│       ├── src/
│       │   ├── context.ts                  # HttpPlatformProvider, usePlatformClient, useApiClient
│       │   ├── use-loading.ts              # useHttpLoading (useSyncExternalStore)
│       │   ├── use-resource.ts             # useResource (useSyncExternalStore + ParseHolder)
│       │   ├── use-mutation.ts             # useMutation (mutate + mutateAsync + invalidates)
│       │   └── index.ts                    # Barrel público simétrico con @bank-http/angular
│       ├── tests/unit/                     # Tests con @testing-library/react
│       └── package.json
├── apps/
│   ├── mock-api/                           # API REST simulada en Express 5 (cuentas, movimientos + ?delay & ?fail)
│   ├── accounts-app/                       # Consumidor A: Cuentas (Angular 22 standalone + Signals + Hexagonal)
│   └── movements-app/                      # Consumidor B: Movimientos (React 19 + Vite + Hexagonal)
├── nx.json
├── pnpm-workspace.yaml
├── tsconfig.json
├── oxfmt.config.ts
├── oxlint.config.ts
├── commitlint.config.ts
└── lefthook.yml
```

---

## 5. Patrones de diseño aplicados

| Patrón                                    | Ubicación                                                                                         | Problema que resuelve                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Observer (Push/Pull — External Store)** | `Subscribable`, `LoadingManager`, `Resource`, `Mutation`                                          | Notifica cambios con snapshots inmutables compatibles con Signals (Angular) y `useSyncExternalStore` (React).       |
| **Ports & Adapters (Strategy)**           | `HttpTransport` → `FetchTransport` / `MockTransport`                                              | Desacopla el core del motor de red (`fetch` intercambiable por `XHR`, `Axios` o mock determinista).                 |
| **Chain of Responsibility (Middleware)**  | `Interceptor` `(req, next) => Promise<HttpResponse>`                                              | Permite inyectar auth, trazabilidad (`X-Correlation-Id`), logging o manejo 401 sin modificar el core (Open/Closed). |
| **Factory + Facade**                      | `createPlatformClient(config)` y `provideHttpPlatform(...)`                                       | Instancias aisladas por app/microfrontend (sin singletons globales) y configuración en 1 línea.                     |
| **Finite State Machine**                  | `Resource<T>` (opcional) y ciclo de petición en UI (`idle`/`loading`/`success`/`error`/`aborted`) | Evita estados imposibles y controla _race conditions_ con `AbortController`.                                        |
| **Adapter / Interop (Standard Schema)**   | `parser.ts` (`StandardSchemaV1` + mappers puros)                                                  | Valida payloads con Valibot/Zod/ArkType/Effect en frontera sin añadir dependencias al core.                         |

## Referencias

- Requerimientos detallados y criterios de aceptación: [docs/requirements.md](./requirements.md)
- Decisiones arquitectónicas (ADRs): [docs/adr/](./adr/)
