# Error Mappers en `@bank-http/core`

Un **`HttpErrorMapper`** es una función pura `(error: HttpError) => HttpError` que traduce errores HTTP técnicos en códigos de negocio (`reason`) y mensajes amigables para la UI, sin efectos secundarios.

## Modelo de `HttpError`: 3 dimensiones claras

| Campo     | Quién lo asigna   | Qué responde                             | Ejemplo                                                   |
| --------- | ----------------- | ---------------------------------------- | --------------------------------------------------------- |
| `code`    | `@bank-http/core` | ¿Qué falló técnicamente?                 | `'HTTP_CLIENT_ERROR'`, `'TIMEOUT_ERROR'`, `'PARSE_ERROR'` |
| `outcome` | `@bank-http/core` | ¿Se ejecutó la operación en el servidor? | `'not_sent'`, `'rejected'`, `'unknown'`, `'succeeded'`    |
| `reason`  | Tu `errorMapper`  | ¿Por qué falló en el negocio?            | `'INSUFFICIENT_FUNDS'`, `'DAILY_LIMIT_EXCEEDED'`          |

### Taxonomía completa

| `error.code`        | Causa                                                                               | `error.outcome`                            | Reintentable                                           |
| ------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------ |
| `REQUEST_ERROR`     | Construcción inválida en cliente (URL/origen, traversal, headers, JSON, Web Crypto) | `'not_sent'`                               | No                                                     |
| `NETWORK_ERROR`     | Error de red/CORS/transporte (o corte al leer body de `2xx`)                        | `'unknown'` / `'succeeded'`                | Sí (idempotentes o `Idempotency-Key`; No si `2xx`)     |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                                 | `'unknown'` / `'succeeded'`                | Sí en intento idempotente / No en `deadlineMs` o `2xx` |
| `ABORTED_ERROR`     | Cancelación vía `AbortSignal`                                                       | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                     |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx`                                                                    | `'rejected'` (`408`: `'unknown'`)          | Solo `408` y `429`                                     |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (mensajes internos enmascarados por defecto)                       | `'unknown'` (`501`/`503`: `'rejected'`)    | `502`, `503` y `504`                                   |
| `PARSE_ERROR`       | JSON inválido en `2xx`, fallo de schema o parser asíncrono                          | `'succeeded'`                              | No                                                     |
| `UNKNOWN_ERROR`     | Error no clasificado (mensaje genérico; original en `cause`)                        | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                     |

## 1. Extraer códigos de negocio con `problemDetailsMapper`

Si tu backend responde en formato **RFC 9457 Problem Details** (`{ type, title, status, detail, code }`), incluye `problemDetailsMapper` al inicio de la cadena para poblar `error.reason` automáticamente:

```ts
import { createApiClient, createProblemDetailsMapper, problemDetailsMapper } from '@bank-http/core';

// Por defecto lee `details.code`
const api = createApiClient({
    baseUrl: '/api',
    errorMapper: [problemDetailsMapper, bankingErrorMapper],
});

// Si tu backend usa otro campo (ej. `errorCode`):
const customProblemMapper = createProblemDetailsMapper({ codeField: 'errorCode' });
```

## 2. Escalar muchos códigos por status con diccionarios (`Record`)

Cuando un mismo `status` (como `400`, `422` o `503`) representa varios escenarios de negocio, evita cadenas de `if/else` y resuelve por prioridad: **`reason` → `status` → error original**.

```ts
import type { HttpErrorMapper } from '@bank-http/core';

export type BankingReason =
    | 'CORE_MAINTENANCE'
    | 'RENIEC_UNAVAILABLE'
    | 'INSUFFICIENT_FUNDS'
    | 'DAILY_LIMIT_EXCEEDED'
    | 'ACCOUNT_BLOCKED';

const MESSAGE_BY_REASON: Readonly<Record<BankingReason, string>> = {
    CORE_MAINTENANCE: 'Estamos en mantenimiento programado. Intenta en unos minutos.',
    RENIEC_UNAVAILABLE: 'No pudimos validar tu identidad en este momento.',
    INSUFFICIENT_FUNDS: 'No cuentas con saldo suficiente para esta operación.',
    DAILY_LIMIT_EXCEEDED: 'Superaste tu límite diario de operaciones.',
    ACCOUNT_BLOCKED: 'Tu cuenta se encuentra bloqueada. Comunícate con soporte.',
};

const FALLBACK_BY_STATUS: Readonly<Record<number, string>> = {
    401: 'Tu sesión expiró. Vuelve a iniciar sesión.',
    503: 'Servicio temporalmente no disponible. Intenta nuevamente.',
};

export const bankingErrorMapper: HttpErrorMapper = (error) => {
    const byReason = error.reason ? MESSAGE_BY_REASON[error.reason as BankingReason] : undefined;
    if (byReason) {
        return error.with({ message: byReason });
    }

    const byStatus = error.status !== undefined ? FALLBACK_BY_STATUS[error.status] : undefined;
    if (byStatus) {
        return error.with({ message: byStatus });
    }

    return error;
};
```

## 3. Componer múltiples mappers y protecciones del pipeline

Al pasar un arreglo en `errorMapper: [mapperA, mapperB, mapperC]`:

1. **Orden izquierda → derecha**: cada mapper recibe el `HttpError` devuelto por el anterior.
2. **Aislamiento por mapper**: si `mapperB` lanza una excepción, se salta sin perder el trabajo de `mapperA`, continúa `mapperC` y el fallo se reporta en `context.mapperError` hacia `onError`.
3. **Invariantes protegidas**: después de tus mappers, el core vuelve a aplicar la seguridad de `outcome` y `retryable`:
    - Un mapper **nunca** puede hacer reintentable un `POST`/`PATCH` con `outcome: 'unknown'` ni rebajar `'succeeded'` o `'not_sent'`.
    - Solo puede refinar `'rejected' → 'succeeded'` (ej. `409 DUPLICATE_REQUEST`) o `'unknown' → 'succeeded'` cuando existe evidencia de status HTTP válido (`>= 100`).
4. **Inmutabilidad con `error.with(...)`**: usa siempre `error.with({ message, reason })` (preserva `stack`, `details` no enumerable, `cause`, `correlationId` y `serverRequestId`).

> Para empaquetar presets reutilizables entre apps, `@bank-http/core` también exporta `composeErrorMappers([...])`.

## Siguiente paso

Configura telemetría, analítica y redirecciones en [Error Handlers](./error-handlers.md).
