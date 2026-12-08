# Requerimientos y Criterios de Aceptación

Especificación técnica derivada de [Caso_Tecnico_Frontend_Platform_Engineering.md](./Caso_Tecnico_Frontend_Platform_Engineering.md) que define el alcance exacto, los contratos esperados y los criterios de verificación antes de iniciar la implementación.

---

## 1. Requerimientos de `@bank/http-core`

### 1.1 Capa HTTP (`src/http/`)

| ID          | Requerimiento                     | Criterio de aceptación                                                                                                                                                                                                                                                                                              |
| ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CORE-01** | Operaciones REST tipadas          | Soporta `get<T>`, `post<T, B>`, `put<T, B>`, `delete<T>` y `request<T, B>`, devolviendo `HttpResponse<T>` (`data`, `status`, `headers`, `durationMs`, `correlationId`).                                                                                                                                             |
| **CORE-02** | Configuración jerárquica          | Permite defaults globales < configuración de instancia (`baseUrl`, `headers`, `timeoutMs`, `retry`, `interceptors`, `onError`, `errorMapper`) < overrides por petición (`headers`, `params`, `timeoutMs`, `signal`, `retry`, `trackLoading`).                                                                       |
| **CORE-03** | Transporte desacoplado            | Implementa `FetchTransport` sobre `fetch` + `AbortController` detrás de la interfaz `HttpTransport`, inyectable para tests o motores alternativos.                                                                                                                                                                  |
| **CORE-04** | Pipeline de interceptores         | Soporta interceptores tipo middleware `(req, next) => Promise<HttpResponse>` registrados en config inicial o dinámicamente con función de desuscripción.                                                                                                                                                            |
| **CORE-05** | Manejo centralizado de errores    | Normaliza todos los fallos a `HttpError` con taxonomía explícita (`NETWORK_ERROR`, `TIMEOUT_ERROR`, `ABORTED_ERROR`, `HTTP_CLIENT_ERROR`, `HTTP_SERVER_ERROR`, `PARSE_ERROR`, `UNKNOWN_ERROR`), `status`, `details`, `correlationId`, `retryable`, type guard `isHttpError`, `errorMapper` y hook global `onError`. |
| **CORE-06** | Resiliencia bancaria              | Soporta timeout configurable combinado con `AbortSignal` externo y retry con backoff exponencial **solo en errores transitorios y métodos idempotentes (`GET`, `PUT`, `DELETE`) por defecto** (nunca reintento ciego en `POST`).                                                                                    |
| **CORE-07** | Estado de carga global y por ruta | `LoadingManager` (extiende `Subscribable`) lleva conteo de peticiones concurrentes (`pendingCount`, `isLoading`, `byKey`) con snapshots inmutables y opción `trackLoading: false` para llamadas silenciosas.                                                                                                        |

### 1.2 Capa de Estado (`src/state/`)

| ID           | Requerimiento                | Criterio de aceptación                                                                                                                                                                                                                                          |
| ------------ | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **STATE-01** | Primitiva reactiva agnóstica | `Subscribable` expone `subscribe(listener) => unsubscribe` sin dependencias externas; todos los snapshots son inmutables (compatibles con Angular Signals y React `useSyncExternalStore`).                                                                      |
| **STATE-02** | `Resource<T>`                | Máquina de estados (`idle`, `loading`, `success`, `error`), `isFetching` separado para refetch sin borrar data previa, deduplicación de peticiones en vuelo y cancelación real vía `AbortController`.                                                           |
| **STATE-03** | `Mutation<TVars, TData>`     | Gestiona estado de mutaciones (`mutateAsync`, `reset`) y dispara invalidación automática de recursos al completarse con éxito.                                                                                                                                  |
| **STATE-04** | `PlatformClient`             | Orquesta caché por clave normalizada (hash determinista de ruta + parámetros), `invalidate(prefix)` para refrescar observadores activos, `clear()` para limpieza de sesión (logout bancario) y verificación segura `isPlatformClient` (basada en `Symbol.for`). |

---

## 2. Requerimientos de los adaptadores por framework

### 2.1 `@bank/http-angular`

- **Dependencias**: `@bank/http-core` en `dependencies` (`workspace:*`) y `@angular/core` (`>=18`) en `peerDependencies`.
- **Provider único**: `provideHttpPlatform(config | instance | factory)` usando `makeEnvironmentProviders` y `useFactory` (permite `inject()` dentro de la factory y es seguro para SSR).
- **APIs reactivas basadas en Signals**:
    - `injectHttpGet<T>(urlOrFn, options?)`: soporta URL fija o función reactiva que lee Signals (estilo `httpResource`), cancelando peticiones previas en `effect` `onCleanup` y limpiando suscripciones automáticamente al destruirse el componente.
    - `injectHttpPost<T, B>`, `injectHttpPut<T, B>`, `injectHttpDelete<T>`: exponen `data`, `error`, `isPending`, `isSuccess`, `isError` como Signals, más `mutate()` (seguro para templates sin _Unhandled Promise Rejection_) y `mutateAsync()`.
    - `injectHttpLoading(route?)`: retorna `Signal<boolean>` global o filtrado por ruta.
    - `injectPlatformClient()`: acceso de bajo nivel para guards, servicios o `clear()` en logout.
- **Zero-config por defecto**: el consumidor no debe verse obligado a definir `key` ni `loadingKey` manualmente; se derivan automáticamente de la ruta normalizada.

### 2.2 `@bank/http-react`

- **Dependencias**: `@bank/http-core` en `dependencies` (`workspace:*`) y `react` (`>=18`) en `peerDependencies`.
- **Provider**: `<HttpPlatformProvider client={...}>` (o configuración directa) + `usePlatformClient()`.
- **Hooks simétricos sobre `useSyncExternalStore`**:
    - `useHttpGet<T>(urlOrNull, options?)`
    - `useHttpPost<T, B>`, `useHttpPut<T, B>`, `useHttpDelete<T>` (`mutate` + `mutateAsync`)
    - `useHttpLoading(route?)`

---

## 3. Requerimientos de servicios simulados y consumidores

### 3.1 API REST simulada (`services/mock-api`)

| Método y endpoint                                     | Comportamiento                                                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/accounts`                                   | Lista de cuentas bancarias ficticias (`id`, `alias`, `number`, `currency`, `balance`, `status`).                           |
| `GET /api/accounts/:id`                               | Detalle completo de cuenta (`cci`, `owner`, `availableBalance`, `updatedAt`); `404` si no existe.                          |
| `GET /api/movements`                                  | Lista de movimientos (`id`, `accountId`, `type`, `amount`, `currency`, `description`, `date`).                             |
| `GET /api/movements/:id`                              | Detalle de un movimiento; `404` si no existe.                                                                              |
| `POST /api/movements`                                 | Valida campos requeridos (`400` con `details` si falta dato o monto inválido) y registra el movimiento en memoria (`201`). |
| `PUT /api/accounts/:id` / `DELETE /api/movements/:id` | Endpoints de soporte para demostrar el CRUD completo (`GET`, `POST`, `PUT`, `DELETE`).                                     |

- **Simulación de resiliencia en vivo**: query params `?delay=<ms>` y `?fail=<status>` (ej. `500`, `401`) para demostrar estados de carga, timeouts y errores en la sustentación.

### 3.2 Consumidores independientes

- **Consumidor A — `apps/accounts-app` (Angular standalone + Signals)**:
    - Usa `@bank/http-angular` como dependencia del workspace.
    - Muestra barra de carga global (`injectHttpLoading()`), listado de cuentas, vista de detalle reactivo (`/accounts/:id` con `withComponentInputBinding()`), visualización clara de `HttpError` con botón de reintento y control para simular latencia/error.
- **Consumidor B — `apps/movements-app` (React + Vite)**:
    - Usa `@bank/http-react` como dependencia del workspace.
    - Muestra indicador de carga global y por acción, listado de movimientos, vista de detalle, formulario de registro (`POST /api/movements`) con invalidación automática de la lista (`invalidates: ['/movements']`) y manejo visual de errores de validación/servidor.

---

## 4. Calidad, empaquetado, CI/CD y evolución

- **Pruebas unitarias**: `ErrorNormalizer`, `LoadingManager` (concurrencia y keys), `Resilience` (timeout y retry idempotente), `Resource` (dedupe, estados y cancelación), `PlatformClient` (`invalidate` y `clear`), más tests de adaptadores (`TestBed` para Angular y `@testing-library/react` para React).
- **Pruebas de integración**: flujos completos de `ApiClient` + `FetchTransport` + interceptores + estados de carga + errores reales contra **MSW (`msw/node`)**.
- **Empaquetado verificable**: cada paquete genera ESM + declaraciones `.d.ts`, declara `"exports"` estrictos y `"sideEffects": false`, y pasa **`publint --strict`** + **`@arethetypeswrong/cli` (`attw --pack`)**.
- **Pipeline CI/CD (GitHub Actions)**: ejecuta `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, verificación de empaquetado (`publint`/`attw`) y `pnpm pack` subiendo los `.tgz` como artifacts descargables.
- **Versionamiento y evolución**: SemVer automatizado con `nx release` (`projectsRelationship: "fixed"` + Conventional Commits validados por `commitlint` + `lefthook`), encapsulación vía `exports` y política de deprecación documentada.

---

## 5. Fuera de alcance (explícito)

Para mantener el foco en la calidad técnica del reto, se descartan intencionalmente en esta fase:

- Caché avanzado tipo SWR (`staleTime`, revalidación por foco de ventana, garbage collection por timers, persistencia en `localStorage`).
- _Optimistic updates_ o paginación infinita.
- Integración con servicios bancarios reales o flujos OAuth reales (se demuestra extensibilidad vía interceptores).
- Schematics `ng-add` en `@bank/http-angular` (opcional solo si queda margen al cerrar todos los entregables obligatorios; de lo contrario, documentado en el roadmap de evolución).
