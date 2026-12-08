# Arquitectura Base — Bank HTTP Platform

La plataforma adopta el patrón **Headless Core + Thin Framework Adapters** (inspirado en TanStack): toda la lógica HTTP, resiliencia, manejo de errores y gestión de estado asíncrono vive en un único núcleo agnóstico (`@bank/http-core`), mientras que los adaptadores (`@bank/http-angular` y `@bank/http-react`) son capas delgadas que conectan sus primitivas reactivas al ecosistema de cada framework.

## 1. Arquitectura de capas y dependencias

```mermaid
flowchart TD
    subgraph Consumers["Consumidores Independientes (apps/*)"]
        A["apps/accounts-app (Angular + Signals)"]
        B["apps/movements-app (React + Vite)"]
    end

    subgraph Adapters["Thin Framework Adapters (packages/*)"]
        ANG["@bank/http-angular (Signals + DI + DestroyRef)"]
        REA["@bank/http-react (Hooks + useSyncExternalStore)"]
    end

    subgraph Core["Núcleo Agnóstico — 0 dependencias de UI (packages/http-core)"]
        CORE["@bank/http-core (ApiClient, PlatformClient, Resource, Mutation, LoadingManager)"]
    end

    subgraph Infra["Transporte y Servicios Simulados"]
        FETCH["FetchTransport (fetch nativo + AbortController)"]
        MOCK["services/mock-api (REST API simulada)"]
    end

    A --> ANG
    B --> REA
    ANG --> CORE
    REA --> CORE
    CORE --> FETCH
    FETCH --> MOCK
```

### Reglas de frontera (validadas automáticamente con `oxlint`)

| Paquete / Capa           | Puede importar                                                              | Prohibido importar                        |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------------------- |
| **`@bank/http-core`**    | Solo TypeScript / Web APIs estándar (`fetch`, `AbortController`, `Headers`) | `@angular/*`, `react`, `react-dom`, `vue` |
| **`@bank/http-angular`** | `@bank/http-core` (`dependencies`), `@angular/core` (`peerDependencies`)    | `react`, `react-dom`, `vue`               |
| **`@bank/http-react`**   | `@bank/http-core` (`dependencies`), `react` (`peerDependencies`)            | `@angular/*`, `vue`                       |
| **`apps/*`**             | Su adaptador correspondiente (y tipos del core si aplica)                   | Imports relativos hacia `packages/*/src`  |

> Cada consumidor declara el paquete como dependencia real del workspace (`workspace:*`), consumiendo el bundle compilado (`dist/` y `exports`), nunca archivos fuente internos.

---

## 2. Arquitectura interna de `@bank/http-core`

El core se divide en dos subcapas cohesionadas: **`http/`** (transporte, pipeline, resiliencia y errores) y **`state/`** (estado asíncrono agnóstico mediante `Subscribable`).

```mermaid
flowchart LR
    subgraph StateLayer["Subcapa state/ (Observer Push/Pull)"]
        PC["PlatformClient (cache, invalidate, clear)"]
        RES["Resource<T> (dedupe, cancel, snapshot)"]
        MUT["Mutation<TVars, TData> (mutateAsync, invalidate)"]
        SUB["Subscribable (subscribe / notify)"]
        RES -.-> SUB
        MUT -.-> SUB
        PC --> RES
        PC --> MUT
    end

    subgraph HttpLayer["Subcapa http/ (Ports & Adapters + Pipeline)"]
        API["ApiClient (get, post, put, delete)"]
        LOAD["LoadingManager (global + por ruta)"]
        PIPE["Interceptor Pipeline (req, next)"]
        RSL["Resilience (Timeout + Retry idempotente)"]
        PORT["HttpTransport (Port)"]
        FT["FetchTransport (fetch + AbortController)"]
        ERR["ErrorNormalizer -> HttpError"]

        LOAD -.-> SUB
        API --> LOAD
        API --> PIPE
        PIPE --> RSL
        RSL --> PORT
        PORT --> FT
        RSL --> ERR
    end

    PC --> API
```

---

## 3. Flujo de una petición y ciclo de estados

### Secuencia de lectura reactiva y mutación con invalidación

```mermaid
sequenceDiagram
    participant UI as Componente (Angular / React)
    participant AD as Adapter (@bank/http-angular o react)
    participant RES as Resource / Mutation (http-core)
    participant API as ApiClient + Interceptores
    participant TR as FetchTransport (fetch)

    UI->>AD: injectResource("/movements", ...) / useResource("/movements", ...)
    AD->>RES: subscribe(listener) + fetchIfIdle()
    RES->>API: get("/movements", signal)
    API->>API: LoadingManager.start("/movements")
    API->>TR: send(NormalizedRequest)
    TR-->>API: RawResponse (200 OK)
    API->>API: LoadingManager.stop("/movements")
    API-->>RES: HttpResponse<Movement[]>
    RES-->>AD: notify() -> getSnapshot()
    AD-->>UI: Actualiza Signal / Hook automáticamente

    Note over UI,TR: Registro de movimiento (POST) con invalidación automática
    UI->>AD: createMovement.mutate(payload)
    AD->>RES: Mutation.mutateAsync(payload)
    RES->>API: post("/movements", payload)
    API->>TR: send(POST)
    TR-->>API: 201 Created
    RES->>RES: PlatformClient.invalidate("/movements")
    RES-->>UI: Refresca la lista activa sin código extra
```

### Máquina de estados de `Resource<T>`

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> loading: fetch() sin data previa
    loading --> success: respuesta 2xx (isFetching = false)
    loading --> error: HttpError normalizado (isFetching = false)
    success --> success: refetch() mantiene data previa (isFetching = true -> false)
    success --> error: refetch() falla (error actualizado)
    error --> loading: refetch() sin data previa
    error --> success: refetch() exitoso
    loading --> idle: cancel() / reset()
```

---

## 4. Estructura de carpetas del monorepo

```text
bank-http-platform/
├── .github/
│   └── workflows/
│       ├── ci.yml                          # format:check, lint, typecheck, build, test, publint/attw, pack (.tgz)
│       └── release.yml                     # Versionamiento SemVer y release con Nx Release
├── docs/
│   ├── Caso_Tecnico_Frontend_Platform_Engineering.md
│   ├── architecture.md                     # Este documento
│   ├── requirements.md                     # Requerimientos funcionales, técnicos y criterios de aceptación
│   └── adr/                                # Architecture Decision Records (ADRs)
│       ├── 001-headless-core-and-adapters.md
│       ├── 002-fetch-transport-and-resilience.md
│       ├── 003-versioning-and-evolution.md
│       ├── 004-security-boundaries-and-banking-hardening.md
│       └── 005-angular-adapter-signals-and-di.md
├── packages/
│   ├── http-core/                          # @bank/http-core (0 deps de UI, núcleo agnóstico)
│   │   ├── src/
│   │   │   ├── primitives/
│   │   │   │   └── subscribable.ts         # Primitiva Observer Push/Pull (0 imports internos)
│   │   │   ├── utils/
│   │   │   │   ├── url.ts                  # normalizeRoutePath, buildRequestUrl
│   │   │   │   └── headers.ts              # mergeHeaders, hasHeaderCaseInsensitive
│   │   │   ├── http/
│   │   │   │   ├── api-client.ts           # ApiClient (get, post, put, delete, config merge)
│   │   │   │   ├── errors.ts               # HttpError, HttpErrorCode, isHttpError, ErrorNormalizer
│   │   │   │   ├── interceptors.ts         # Pipeline middleware (req, next)
│   │   │   │   ├── loading-manager.ts      # Estado de carga global y por ruta (Subscribable)
│   │   │   │   ├── resilience.ts           # Timeout + retry seguro solo en métodos idempotentes
│   │   │   │   ├── transport.ts            # Puerto HttpTransport + FetchTransport
│   │   │   │   └── types.ts                # Contratos públicos HTTP
│   │   │   ├── state/
│   │   │   │   ├── key.ts                  # Hash determinista y normalización de rutas/claves
│   │   │   │   ├── resource.ts             # Resource<T> (máquina de estados, dedupe, cancelación)
│   │   │   │   ├── mutation.ts             # Mutation<TVars, TData> (mutateAsync, invalidación)
│   │   │   │   └── platform-client.ts      # PlatformClient (cache, invalidate, clear)
│   │   │   └── index.ts                    # Superficie pública controlada
│   │   ├── tests/
│   │   │   ├── unit/                       # Pruebas unitarias aisladas (MockTransport)
│   │   │   └── integration/                # Flujos completos contra MSW (msw/node)
│   │   └── package.json
│   ├── http-angular/                       # @bank/http-angular (peer: @angular/core >=20, dep: @bank/http-core)
│   │   ├── src/
│   │   │   ├── tokens.ts                   # HTTP_PLATFORM_CLIENT, injectPlatformClient, injectApiClient
│   │   │   ├── features.ts                 # withHttpInterceptors, withHttpRetry, withHttpErrorMapper, withHttpErrorHandler
│   │   │   ├── provide.ts                  # provideHttpPlatform(config | instance | factory, ...features)
│   │   │   ├── inject-loading.ts           # injectHttpLoading (Signal<boolean> global)
│   │   │   ├── inject-resource.ts          # injectResource -> HttpResourceRef (effect + untracked + !hasObservers)
│   │   │   ├── inject-mutation.ts          # injectMutation -> HttpMutationRef (mutate + mutateAsync + invalidates)
│   │   │   └── index.ts                    # Barrel público v1 (10 primitivas + re-exports curados del core)
│   │   ├── tests/unit/                     # Tests con Angular TestBed zoneless (Signals + DestroyRef)
│   │   └── package.json
│   └── http-react/                         # @bank/http-react (peer: react, dep: @bank/http-core)
│       ├── src/
│       │   ├── context.tsx                 # HttpPlatformProvider + usePlatformClient
│       │   ├── use-resource.ts             # useResource (useSyncExternalStore)
│       │   ├── use-mutation.ts             # useMutation (mutate + mutateAsync)
│       │   ├── use-http.ts                 # useHttpGet, useHttpPost/Put/Delete, useHttpLoading
│       │   └── index.ts
│       ├── tests/                          # Tests con @testing-library/react
│       └── package.json
├── services/
│   └── mock-api/                           # API REST simulada (cuentas y movimientos + ?delay & ?fail)
├── apps/
│   ├── accounts-app/                       # Consumidor A: Cuentas (Angular standalone + Signals)
│   └── movements-app/                      # Consumidor B: Movimientos (React + Vite)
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

| Patrón                                    | Ubicación                                                   | Problema que resuelve                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Observer (Push/Pull — External Store)** | `Subscribable`, `LoadingManager`, `Resource`, `Mutation`    | Notifica cambios con snapshots inmutables compatibles con Signals (Angular) y `useSyncExternalStore` (React).       |
| **Ports & Adapters (Strategy)**           | `HttpTransport` → `FetchTransport` / `MockTransport`        | Desacopla el core del motor de red (`fetch` intercambiable por `XHR`, `Axios` o mock determinista).                 |
| **Chain of Responsibility (Middleware)**  | `Interceptor` `(req, next) => Promise<HttpResponse>`        | Permite inyectar auth, trazabilidad (`X-Correlation-Id`), logging o manejo 401 sin modificar el core (Open/Closed). |
| **Factory + Facade**                      | `createPlatformClient(config)` y `provideHttpPlatform(...)` | Instancias aisladas por app/microfrontend (sin singletons globales) y configuración en 1 línea.                     |
| **Finite State Machine**                  | `Resource<T>` (`idle` / `loading` / `success` / `error`)    | Evita estados imposibles y controla _race conditions_ con `AbortController`.                                        |

## Referencias

- Requerimientos detallados y criterios de aceptación: [docs/requirements.md](./requirements.md)
- Decisiones arquitectónicas (ADRs): [docs/adr/](./adr/)
