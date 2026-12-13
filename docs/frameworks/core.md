# Guía completa de `@bank-http/core`

Referencia detallada del cliente HTTP agnóstico de frameworks: configuración avanzada, interceptores, validación con **Standard Schema v1**, manejo de errores (`HttpError`), resiliencia, estado de carga, caché opcional y testing.

> ¿Solo necesitas inicializar el cliente y hacer peticiones básicas? Ve al [Quick Start de `@bank-http/core`](../../packages/http-core/README.md).

## Configuración avanzada (`createApiClient`)

```ts
import {
    createApiClient,
    problemDetailsMapper,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpInterceptor,
} from '@bank-http/core';

const authInterceptor: HttpInterceptor = async (req, next) => {
    const token = await getAccessToken();
    return token ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } }) : next(req);
};

const domainErrorMapper: HttpErrorMapper = (error) =>
    error.status === 503 ? error.with({ message: 'Servicio temporalmente no disponible.' }) : error;

const telemetryHandler: HttpErrorHandler = (error, ctx) => {
    telemetry.captureException(error, {
        code: error.code,
        status: error.status,
        outcome: error.outcome,
        reason: error.reason,
        correlationId: error.correlationId,
        serverRequestId: error.serverRequestId,
        method: ctx?.method,
        url: ctx?.url, // ya sanitizada sin query string ni fragmentos
        durationMs: ctx?.durationMs,
    });
};

export const api = createApiClient({
    baseUrl: 'https://bff.bank.internal/api',
    allowedOrigins: ['https://auth.bank.internal'],
    timeoutMs: 8_000,
    deadlineMs: 20_000,
    credentials: 'include',
    headers: { 'X-Channel': 'web' },
    retry: { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 5_000 },
    interceptors: [authInterceptor],
    errorMapper: [problemDetailsMapper, domainErrorMapper],
    onError: [telemetryHandler],
});
```

| Opción                 | Propósito                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `baseUrl`              | Prefijo base relativo (`/api` con reverse proxy) o absoluto (`https://bff.bank.internal/api`).    |
| `allowedOrigins`       | Allowlist explícita de orígenes adicionales permitidos para URLs absolutas (_deny-by-default_).   |
| `timeoutMs`            | Timeout por intento individual en ms (por defecto `10_000`; `0` o `Infinity` lo desactiva).       |
| `deadlineMs`           | Presupuesto total de tiempo a través de todos los reintentos y backoffs (no reintentable).        |
| `credentials`          | Modo de credenciales Fetch (`'same-origin'`, `'include'`, `'omit'`).                              |
| `retry`                | Política por defecto de reintentos exponenciales con _full jitter_ y soporte de `Retry-After`.    |
| `exposeServerMessages` | `false` por defecto: enmascara mensajes internos en `5xx` para evitar fugas a la UI.              |
| `errorMapper`          | Función o arreglo ejecutado izquierda → derecha con aislamiento por mapper (`ctx.mapperError`).   |
| `onError`              | Observador o arreglo ejecutado en paralelo (`Promise.allSettled`) con aislamiento de excepciones. |

## Interceptores (patrón cebolla)

Los interceptores se ejecutan en orden de registro a la ida y en orden inverso a la vuelta. Las peticiones son inmutables (`NormalizedRequest`), por lo que clonas solo cuando modificas campos:

```ts
const timingInterceptor: HttpInterceptor = async (req, next) => {
    const startedAt = performance.now();
    const res = await next(req);
    metrics.recordLatency(req.url, performance.now() - startedAt);
    return res;
};

// Registro dinámico con cleanup idempotente:
const unsubscribe = api.interceptors.use(timingInterceptor);
unsubscribe();
```

## Validación de respuestas (`parse` + Standard Schema v1)

`options.parse` en `api.get/post/...`, `client.resource()` y `client.mutation()` acepta:

- **Funciones síncronas**: `(raw: unknown) => T`.
- **Standard Schema v1** (sin dependencias runtime en `@bank-http/core`):
    - **Directo**: **Zod** (`3.24+` / `v4`, incluido `zod/mini`), **Valibot** (`v1+`) y **ArkType** (`v2+`).
    - **Con adaptador de la librería**: **Effect Schema** mediante `Schema.standardSchemaV1(schema)`.

```ts
import { encodePath } from '@bank-http/core';
import * as z from 'zod/mini';

const AccountSchema = z.object({
    id: z.string(),
    alias: z.string(),
    balance: z.number(),
});

// Inferencia automática de `account` a partir del schema
const { data: account } = await api.get(encodePath`/accounts/${accountId}`, {
    parse: AccountSchema,
});

// O con una función pura sin librerías externas
const { data: accounts } = await api.get('/accounts', {
    parse: toAccounts,
});
```

> `parse` es estrictamente síncrono en toda la librería: cualquier fallo de validación (`issues`), excepción o promesa devuelta se normaliza a `HttpError` con `code: 'PARSE_ERROR'`, `outcome: 'succeeded'` y mensaje genérico (`'Invalid response format'`). Los `issues` quedan en `error.cause` como propiedad no enumerable (excluidos de `toJSON()` y `Object.keys()`).

## Rutas seguras, query params y cuerpos binarios

```ts
import { encodePath } from '@bank-http/core';

// Query params (`undefined` y `null` se omiten automáticamente)
const { data } = await api.get<Account[]>('/accounts', {
    params: { status: 'ACTIVE', currency: undefined },
});

// `encodePath` protege contra path traversal (`../admin`)
await api.delete<void>(encodePath`/movements/${movementId}`);
```

Los cuerpos `FormData`, `Blob`, `File`, `URLSearchParams`, `ArrayBuffer`, `TypedArray` y `ReadableStream` se envían tal cual sin serializar a JSON.

## Manejo de errores (`HttpError`)

Todo error en el pipeline se normaliza a una única clase `HttpError` con tres dimensiones ortogonales:

- **`code`**: qué falló a nivel técnico.
- **`outcome`**: si la operación se ejecutó en el servidor (`'not_sent' | 'rejected' | 'unknown' | 'succeeded'`).
- **`reason`**: código de negocio poblado por `errorMapper` (ej. `'INSUFFICIENT_FUNDS'`).

| `error.code`        | Causa                                                                            | `error.outcome`                            | Reintentable                                                             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `REQUEST_ERROR`     | Error de construcción cliente (URL/origen, traversal, headers, JSON, Web Crypto) | `'not_sent'`                               | No                                                                       |
| `NETWORK_ERROR`     | Error de red o transporte (o corte al leer body de `2xx`)                        | `'unknown'` / `'succeeded'`                | Sí en métodos idempotentes o con `Idempotency-Key` (No si `2xx`)         |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                              | `'unknown'` / `'succeeded'`                | Sí (intento idempotente / `Idempotency-Key`) / No (`deadlineMs` o `2xx`) |
| `ABORTED_ERROR`     | Cancelación vía `AbortSignal` (`onError` solo en `POST`/`PATCH` en vuelo)        | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx`                                                                 | `'rejected'` (`408`: `'unknown'`)          | Solo `408` y `429` (idempotentes o con `Idempotency-Key`)                |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (mensajes internos enmascarados)                                | `'unknown'` (`501`/`503`: `'rejected'`)    | `502`, `503` y `504` (idempotentes o con `Idempotency-Key`)              |
| `PARSE_ERROR`       | JSON inválido en `2xx`, fallo de schema o parser asíncrono                       | `'succeeded'`                              | No                                                                       |
| `UNKNOWN_ERROR`     | Error no clasificado (mensaje genérico; original en `cause`)                     | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |

### Helpers de errores y estilo `Result` (`safe`)

```ts
import { isAuthError, isHttpError, isValidationError, safe } from '@bank-http/core';

type BankReason = 'INSUFFICIENT_FUNDS' | 'DAILY_LIMIT_EXCEEDED' | 'ACCOUNT_BLOCKED';

const { data, error } = await safe<HttpResponse<Transfer>, BankReason>(api.post('/transfers', dto));

if (error) {
    if (error.outcome === 'succeeded') {
        showNotice('Operación realizada; actualiza para ver el detalle.');
    } else if (error.outcome === 'unknown') {
        showWarning('Verifica tus movimientos antes de volver a intentar.');
    } else if (error.reason === 'INSUFFICIENT_FUNDS') {
        showError('No cuentas con saldo suficiente.');
    } else if (isAuthError(error)) {
        redirectToLogin();
    } else if (isValidationError(error)) {
        highlightInvalidFields(error.details);
    }
}
```

- `error.details` es no enumerable y `error.toJSON()` excluye `details` y `cause` para evitar fugas de PII en logs.
- Si tu backend usa un campo distinto a `code` para RFC 9457, configura `createProblemDetailsMapper({ codeField: 'errorCode' })`.

## Reintentos y operaciones no idempotentes

Por defecto solo se reintentan métodos idempotentes (`GET`, `PUT`, `DELETE`). Para habilitar reintento seguro en `POST` (el cliente genera y reutiliza un `Idempotency-Key` criptográfico entre intentos):

```ts
await api.post('/transfers', dto, {
    retry: { maxAttempts: 2, retryOnNonIdempotent: true },
});
```

Para desactivar reintentos en una llamada puntual, pasa `{ retry: false }`.

## Estado de carga (`api.loading`)

```ts
const unsubscribe = api.loading.subscribe(() => {
    const { isLoading, pendingCount } = api.loading.getSnapshot();
    updateLoadingIndicator(isLoading, pendingCount);
});

// Excluir peticiones silenciosas (telemetría / polling):
await api.post('/metrics', payload, { trackLoading: false });
```

## Estado y caché opcional (`createPlatformClient`)

```ts
import { createPlatformClient } from '@bank-http/core';

const platform = createPlatformClient({ baseUrl: 'http://localhost:3001/api' });

const accounts = platform.resource('/accounts', { parse: AccountsSchema });
await accounts.fetch();

const createMovement = platform.mutation({
    request: (body: CreateMovementDto) => ({ url: '/movements', method: 'POST', body }),
    parse: MovementSchema,
    invalidates: ['/accounts', '/movements'],
});
await createMovement.mutateAsync(dto);

// Limpieza total en logout (cancela requests activos y purga caché):
platform.clear();
```

## Testing

Inyecta un `HttpTransport` en memoria sin parchear `globalThis.fetch`:

```ts
import { createApiClient, type HttpTransport } from '@bank-http/core';

const mockTransport: HttpTransport = {
    send: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
    }),
};

const api = createApiClient({
    baseUrl: 'http://bank.local/api',
    transport: mockTransport,
});

const { data } = await api.get<Account[]>('/accounts');
```
