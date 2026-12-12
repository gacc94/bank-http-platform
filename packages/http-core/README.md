# @bank-http/core

Cliente HTTP en TypeScript independiente de frameworks y sin dependencias de producción. Estandariza operaciones REST (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`), interceptores, reintentos con `Retry-After`, manejo de errores (`HttpError`), validación de respuestas (`parse`) y estado de carga (`loading`).

Para integración directa con frameworks:

- Angular 20+: [`@bank-http/angular`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-angular#readme)
- React 18/19: [`@bank-http/react`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-react#readme)

## Instalación

**npm**

```bash
npm install @bank-http/core
```

**pnpm**

```bash
pnpm add @bank-http/core
```

**yarn**

```bash
yarn add @bank-http/core
```

## Quick Start

### 1. Crear el cliente

```ts
import { createApiClient } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'web' },
});
```

### 2. Realizar peticiones

```ts
import { encodePath } from '@bank-http/core';

// GET con query params (undefined y null se omiten)
const { data: accounts } = await api.get<Account[]>('/accounts', {
    params: { status: 'ACTIVE', currency: undefined },
});

// GET con codificación segura de parámetros de ruta y validación/mapeo en pipeline
const { data: account } = await api.get(encodePath`/accounts/${accountId}`, {
    parse: (raw) => parseAccount(raw),
});

// POST
const created = await api.post<Movement, CreateMovementDto>('/movements', {
    accountId: 'acc-101',
    type: 'DEBIT',
    amount: 120,
    description: 'Pago de servicios',
});

// PUT
const { data: updated } = await api.put<Account>(encodePath`/accounts/${accountId}`, {
    alias: 'Cuenta Sueldo',
});

// DELETE
await api.delete<void>(encodePath`/movements/${movementId}`);
```

Los cuerpos `FormData`, `Blob`, `File`, `URLSearchParams`, `ArrayBuffer`, `TypedArray` y `ReadableStream` se envían sin serializar a JSON.

### Validación de respuestas (`parse` + Standard Schema v1)

La opción `parse` en `api.get/post/...`, `client.resource()` y `client.mutation()` acepta tanto funciones síncronas `(raw: unknown) => T` como cualquier esquema compatible con **Standard Schema v1** sin agregar dependencias runtime al core:

- **Directo**: **Zod** (`3.24+` / `v4`), **Valibot** (`v1+`) y **ArkType** (`v2+`).
- **Con adaptador de la propia librería**: **Effect Schema** mediante `Schema.standardSchemaV1(schema)`.

```ts
// Con Zod / Valibot / ArkType (inferencia automática de TData)
const { data: accounts } = await api.get('/accounts', { parse: AccountsSchema });

// Con una función pura (sin librería de schemas)
const { data: account } = await api.get('/accounts/1', { parse: toAccount });
```

> `parse` es estrictamente síncrono en toda la librería: un schema que devuelva una `Promise` o reporte `issues` se normaliza a `HttpError` con `code: 'PARSE_ERROR'`, `outcome: 'succeeded'` y mensaje genérico (`'Invalid response format'`), manteniendo el detalle en `error.cause` (excluido de `toJSON()`).

### 3. Manejo de errores (`HttpError`)

Todos los errores se normalizan a `HttpError` (`code`, `status`, `message`, `details`, `correlationId`, `retryable`):

```ts
import { isHttpError } from '@bank-http/core';

try {
    await api.post('/movements', payload);
} catch (error) {
    if (isHttpError(error)) {
        console.error(error.code, error.status, error.message, error.correlationId);
    }
}
```

| `error.code`        | Causa                                                                            | `error.outcome`                            | Reintentable                                                             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `REQUEST_ERROR`     | Error de construcción cliente (URL/origen, traversal, headers, JSON, Web Crypto) | `'not_sent'`                               | No                                                                       |
| `NETWORK_ERROR`     | Error de red o transporte (o corte al leer body de `2xx`)                        | `'unknown'` / `'succeeded'`                | Sí en métodos idempotentes o con `Idempotency-Key` (No si `2xx`)         |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                              | `'unknown'` / `'succeeded'`                | Sí (intento idempotente / `Idempotency-Key`) / No (`deadlineMs` o `2xx`) |
| `ABORTED_ERROR`     | Cancelación vía `AbortSignal` (`onError` solo en `POST`/`PATCH` en vuelo)        | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx`                                                                 | `'rejected'` (`408`: `'unknown'`)          | Solo `408` y `429` (idempotentes o con `Idempotency-Key`)                |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (mensajes internos enmascarados)                                | `'unknown'` (`501`/`503`: `'rejected'`)    | `502`, `503` y `504` (idempotentes o con `Idempotency-Key`)              |
| `PARSE_ERROR`       | JSON inválido en `2xx` o excepción lanzada en `parse`                            | `'succeeded'`                              | No                                                                       |
| `UNKNOWN_ERROR`     | Error no clasificado (mensaje genérico; original en `cause`)                     | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |

### 4. Estado de carga (`api.loading`)

```ts
const unsubscribe = api.loading.subscribe(() => {
    const { isLoading, pendingCount } = api.loading.getSnapshot();
    updateLoadingIndicator(isLoading, pendingCount);
});

// Omitir del indicador global:
await api.post('/metrics', payload, { trackLoading: false });
```

## Configuración avanzada

```ts
import { createApiClient, type HttpError } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: 'https://bff.bank.internal/api',
    timeoutMs: 6_000,
    deadlineMs: 15_000,
    credentials: 'include',
    retry: { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 5_000 },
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
        error.status === 503 ? error.with({ message: 'Servicio temporalmente no disponible.' }) : error,
    onError: (error, context) => {
        telemetry.captureException(error, {
            correlationId: error.correlationId,
            method: context?.method,
            url: context?.url,
            durationMs: context?.durationMs,
        });
    },
});
```

Por defecto solo se reintentan métodos idempotentes (`GET`, `PUT`, `DELETE`). Para habilitar reintento en `POST` (generando un `Idempotency-Key` automático reutilizado en los reintentos):

```ts
await api.post('/transfers', dto, {
    retry: { maxAttempts: 2, retryOnNonIdempotent: true },
});
```

## Estado y caché opcional (`createPlatformClient`)

Si además del cliente HTTP necesitas caché compartida, deduplicación en vuelo e invalidación tras mutaciones:

```ts
import { createPlatformClient } from '@bank-http/core';

const platform = createPlatformClient({ baseUrl: 'http://localhost:3001/api' });

const accounts = platform.resource<Account[]>('/accounts');
await accounts.fetch();

const createMovement = platform.mutation({
    request: (body: CreateMovementDto) => ({ url: '/movements', method: 'POST', body }),
    invalidates: ['/accounts', '/movements'],
});
await createMovement.mutateAsync(dto);

platform.clear(); // cancela peticiones activas y limpia la caché
```

## Testing

Inyecta un `transport` en memoria sin parchear `globalThis.fetch`:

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

const { data } = await api.get<Account[]>('/accounts');
```

## Compatibilidad

| Requisito / Formato | Soporte                                |
| ------------------- | -------------------------------------- |
| Node.js             | `>= 20.0.0`                            |
| Navegadores         | Modernos (`ES2022`), Web Workers y SSR |
| Módulos             | ESM y CJS                              |
| Tipos               | `.d.ts` y `.d.cts`                     |
| Dependencias        | Ninguna (`0`)                          |
