# @bank-http/core

> **Consumo REST de grado bancario en 5 líneas.** Cero dependencias runtime, 100% agnóstico de frameworks y listo para producción en navegador, Web Workers y Node/SSR.

Deja de reescribir `fetch`, timeouts, reintentos peligrosos y `try/catch` distintos en cada repositorio. `@bank-http/core` estandariza **peticiones tipadas, resiliencia, manejo de errores, validación de payloads y estados de carga** en una sola API limpia y predecible.

| Si tu app usa...                                                    | Instala                                                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Angular 20+** (standalone / Signals)                              | [`@bank-http/angular`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-angular#readme) |
| **React 18 / 19** (Hooks / Concurrent)                              | [`@bank-http/react`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-react#readme)     |
| **Vanilla TS, Vue, Web Components, Node/SSR** o tu propio adaptador | **`@bank-http/core`**                                                                                       |

---

## Por qué les gusta a los equipos

- **Cero dependencias (`0 deps`)**: basado en Web `fetch` y `AbortController` estándar (~14 kB gzip ESM/CJS con tipos completos).
- **Un solo error para toda la app (`HttpError`)**: nunca más `TypeError: Failed to fetch` ni `SyntaxError` sueltos; cada fallo trae `code`, `status`, `message`, `correlationId`, `retryable` y `details`.
- **Seguro para banca por defecto**: reintentos exponenciales con _full jitter_, respeto automático a `Retry-After` (`429`/`503`), `408` reintentable, `deadlineMs` total y **`POST` nunca reintenta por defecto** (y si lo habilitas, inyecta un `Idempotency-Key` estable automáticamente).
- **Validación/mapeo en la misma llamada (`parse`)**: conecta Zod, Valibot o tu mapper DTO → Dominio directo en `api.get()` / `api.post()`.
- **Estado de carga incluido (`api.loading`)**: barra global o spinners por ruta sin dependencias externas.
- **Trivial de testear**: inyecta un `transport` en memoria en 3 líneas, sin parchear `globalThis.fetch`.

---

## Instalación

**pnpm**

```bash
pnpm add @bank-http/core
```

**npm**

```bash
npm install @bank-http/core
```

**yarn**

```bash
yarn add @bank-http/core
```

> Disponible en npmjs sin configuración adicional. Si consumes desde un registro corporativo privado, añade a tu `.npmrc`:
>
> ```ini
> @bank-http:registry=https://registry.example.internal/npm/
> ```

---

## Quick Start en 30 segundos

### 1. Crea tu cliente HTTP

```ts
import { createApiClient } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'web-banking' },
    retry: { maxAttempts: 2, baseDelayMs: 300 },
});
```

### 2. Haz peticiones `GET`, `POST`, `PUT` y `DELETE` tipadas

```ts
// GET con query params (valores undefined/null se omiten automáticamente)
const { data: accounts } = await api.get<Account[]>('/accounts', {
    params: { status: 'ACTIVE', currency: undefined },
});

// GET con parse/validación inline (infiere el tipo de retorno automáticamente)
const { data: movements } = await api.get('/movements', {
    parse: (raw) => MovementListSchema.parse(raw),
});

// POST tipado (<Respuesta, Body>) + acceso a metadatos de trazabilidad
const created = await api.post<Movement, CreateMovementDto>('/movements', {
    accountId: 'acc-101',
    type: 'DEBIT',
    amount: 120,
    description: 'Pago de servicios',
});
console.log(created.data, created.status, created.correlationId);

// PUT
const { data: updated } = await api.put<Account>('/accounts/acc-101', {
    alias: 'Cuenta Sueldo',
});

// DELETE (en 204 No Content devuelve status: 204 y data: null)
await api.delete<null>('/movements/mov-1');
```

> También soporta sin configuración extra `FormData`, `Blob`, `File`, `URLSearchParams`, `ArrayBuffer`, `Uint8Array` y `ReadableStream` como cuerpo de petición.

### 3. Maneja cualquier error con un único contrato

```ts
import { isHttpError } from '@bank-http/core';

try {
    await api.post('/movements', payload);
} catch (error) {
    if (isHttpError(error)) {
        // Siempre tipado y normalizado:
        console.error(error.code, error.status, error.message, error.correlationId);
    }
}
```

| `error.code`        | Cuándo ocurre                                                      | Reintentable por defecto         |
| ------------------- | ------------------------------------------------------------------ | -------------------------------- |
| `NETWORK_ERROR`     | Sin conexión, DNS o caída de transporte                            | Sí                               |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                | Sí (intento) / No (`deadlineMs`) |
| `ABORTED_ERROR`     | Cancelación intencional vía `AbortSignal` (no dispara `onError`)   | No                               |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx` (`400`, `401`, `403`, `404`, `422`, `408`, `429`) | Solo `408` y `429`               |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (`500`, `502`, `503`, `504`)                      | Solo `502`, `503` y `504`        |
| `PARSE_ERROR`       | JSON corrupto en `2xx` o excepción lanzada en `parse`              | No                               |
| `UNKNOWN_ERROR`     | Error no serializable o fallo inesperado                           | No                               |

---

## Resiliencia, interceptores y telemetría (listo para producción)

```ts
import { createApiClient, type HttpError } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: 'https://bff.bank.internal/api',
    timeoutMs: 6_000, // por intento
    deadlineMs: 15_000, // máximo total incluyendo reintentos y backoff
    credentials: 'include',
    retry: {
        maxAttempts: 2,
        baseDelayMs: 300,
        maxDelayMs: 5_000,
        // jitter: true por defecto (full jitter contra thundering herd)
        // Respeta automáticamente Retry-After en 429 y 503
    },
    interceptors: [
        async (req, next) => {
            const token = await getAccessToken();
            return next({
                ...req,
                headers: { ...req.headers, Authorization: `Bearer ${token}` },
            });
        },
    ],
    errorMapper: (error: HttpError) =>
        error.status === 503
            ? error.with({ message: 'Servicio temporalmente no disponible. Intenta nuevamente.' })
            : error,
    onError: (error) => {
        telemetry.captureException(error, { correlationId: error.correlationId });
    },
});
```

### Operación `POST` con reintento seguro (`Idempotency-Key` automático)

Por seguridad bancaria, `POST` nunca se reintenta por defecto. Si un endpoint soporta deduplicación por llave de idempotencia, actívalo por petición y el cliente generará y reutilizará el mismo `Idempotency-Key` en todos los intentos:

```ts
await api.post('/transfers', transferDto, {
    retry: { maxAttempts: 2, retryOnNonIdempotent: true },
});
```

### Estado de carga global o por ruta (`api.loading`)

```ts
const unsubscribe = api.loading.subscribe(() => {
    const { isLoading, pendingCount } = api.loading.getSnapshot();
    renderGlobalProgressBar(isLoading, pendingCount);
});

// Para peticiones silenciosas (telemetría, polling):
await api.post('/metrics', payload, { trackLoading: false });
```

---

## `createApiClient` vs `createPlatformClient` (¿cuál elegir?)

`@bank-http/core` separa dos niveles para que nunca pagues complejidad que no necesitas:

| Fábrica                            | Qué te da                                                                                                | Cuándo usarla                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **`createApiClient(config)`**      | Cliente HTTP puro (`get`, `post`, `put`, `delete`, `loading`, `interceptors`)                            | **90% de los casos** — repositorios hexagonales, servicios puros o si ya usas RxJS / TanStack Query / Zustand / Redux.               |
| **`createPlatformClient(config)`** | Todo `ApiClient` en `client.http` **+** caché compartida (`resource`, `mutation`, `invalidate`, `clear`) | Cuando además quieres deduplicación en vuelo, invalidación automática tras mutaciones y limpieza total en logout (`client.clear()`). |

### Ejemplo rápido con `createPlatformClient` (opcional)

```ts
import { createPlatformClient } from '@bank-http/core';

const platform = createPlatformClient({ baseUrl: 'http://localhost:3001/api' });

const accounts = platform.resource<Account[]>('/accounts');
await accounts.fetch();
console.log(accounts.getSnapshot()); // { status: 'success', data: [...], isFetching: false }

const createMovement = platform.mutation({
    request: (body: CreateMovementDto) => ({ url: '/movements', method: 'POST', body }),
    invalidates: ['/accounts', '/movements'],
});
await createMovement.mutateAsync(dto);

// Al cerrar sesión: cancela peticiones activas y purga toda la caché
platform.clear();
```

---

## Testing sin mocks de red pesados

Inyecta el puerto `transport` directamente en tus pruebas unitarias:

```ts
const api = createApiClient({
    baseUrl: 'http://bank.local/api',
    transport: {
        send: async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
        }),
    },
});

const { data } = await api.get('/accounts');
```

---

## Compatibilidad

- **Runtime**: Node `>= 20`, navegadores modernos (`ES2022`), Web Workers y SSR.
- **Formatos**: Dual **ESM** (`dist/index.js`) + **CJS** (`dist/index.cjs`) con tipos `.d.ts` / `.d.cts` verificados con `publint --strict` y `@arethetypeswrong/cli`.
- **Dependencias de producción**: `0`.
