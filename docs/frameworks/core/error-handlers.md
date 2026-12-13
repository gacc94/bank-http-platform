# Error Handlers (`onError`) y `safe()` en `@bank-http/core`

Un **`HttpErrorHandler`** es un observador global de efectos secundarios (_side effects_): analítica, logging estructurado o redirecciones globales. Nunca modifica ni reemplaza el `HttpError` que recibe el consumidor.

## `errorMapper` vs `onError`

| Aspecto        | `errorMapper`                              | `onError`                                                       |
| -------------- | ------------------------------------------ | --------------------------------------------------------------- |
| Naturaleza     | Función **pura** (`HttpError → HttpError`) | **Efectos secundarios** (`void \| Promise<void>`)               |
| Ejecución      | Secuencial (izquierda → derecha)           | En **paralelo** (`Promise.allSettled`), sin bloquear el `throw` |
| Qué recibe     | El error normalizado de la etapa anterior  | El `HttpError` **final ya mapeado** + `HttpErrorContext`        |
| Usos correctos | Extraer `reason`, traducir `message`       | Telemetría, GA4/Adobe, redirección global (`401`/`403`)         |

## 1. Múltiples handlers aislados en paralelo

```ts
import { createApiClient, type HttpErrorHandler } from '@bank-http/core';

const telemetryHandler: HttpErrorHandler = (error, ctx) => {
    telemetry.captureException(error, {
        code: error.code,
        status: error.status,
        outcome: error.outcome,
        reason: error.reason,
        correlationId: error.correlationId,
        serverRequestId: error.serverRequestId,
        method: ctx?.method,
        url: ctx?.url, // ya sanitizada: sin ?query ni #fragment
        durationMs: ctx?.durationMs,
        mapperError: ctx?.mapperError, // poblado si falló algún errorMapper
    });
};

const sessionHandler: HttpErrorHandler = (error) => {
    if (error.status === 401) {
        authEvents.emit('session-expired');
    }
};

export const api = createApiClient({
    baseUrl: '/api',
    onError: [telemetryHandler, sessionHandler],
});
```

- Si `telemetryHandler` tarda o lanza una excepción (por ejemplo, bloqueado por un ad-blocker), `sessionHandler` **se ejecuta igual sin retraso**.
- `error.toJSON()` y `Object.keys(error)` **excluyen `details` y `cause`** (no enumerables), evitando fugas accidentales de PII hacia loggers como Pino o SDKs de observabilidad.

## 2. Cancelaciones (`ABORTED_ERROR`) y telemetría bancaria

| Tipo de cancelación                                                       | ¿Dispara `onError`? | Motivo                                                                      |
| ------------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------- |
| Abort previo al envío (`outcome: 'not_sent'`)                             | ❌ No               | Flujo normal, la petición nunca salió a red.                                |
| Abort en `GET` / `PUT` / `DELETE` (idempotentes)                          | ❌ No               | Navegación o desmontaje normal de componente.                               |
| Abort en vuelo en `POST` / `PATCH` (`outcome: 'unknown'` o `'succeeded'`) | ✅ Sí               | Permite rastrear transferencias o escrituras abandonadas a mitad de camino. |

## 3. Manejo estilo `Result` con `safe()` y `reason` tipado

Para servicios, scripts o flujos encadenados donde prefieres evitar `try/catch`, usa el helper opcional `safe()`:

```ts
import { isAuthError, isValidationError, safe, type HttpResponse } from '@bank-http/core';

type TransferReason = 'INSUFFICIENT_FUNDS' | 'DAILY_LIMIT_EXCEEDED' | 'ACCOUNT_BLOCKED';

const { data, error } = await safe<HttpResponse<Transfer>, TransferReason>(api.post('/transfers', dto));

if (error) {
    if (error.outcome === 'succeeded') {
        return { status: 'verify', message: 'Operación realizada; actualiza para ver el detalle.' };
    }
    if (error.outcome === 'unknown') {
        return { status: 'uncertain', message: 'Verifica tus movimientos antes de volver a intentar.' };
    }
    if (error.reason === 'INSUFFICIENT_FUNDS') {
        return { status: 'rejected', message: 'Saldo insuficiente.' };
    }
    if (isAuthError(error)) {
        return { status: 'auth-required' };
    }
    if (isValidationError(error)) {
        return { status: 'invalid-input', details: error.details };
    }
    return { status: 'failed', correlationId: error.correlationId };
}

return { status: 'ok', transfer: data.data };
```

## Checklist de seguridad para `onError`

- [ ] Nunca envíes `error.details` ni `error.cause` a herramientas externas de analítica (GA4, Adobe Analytics).
- [ ] Usa `ctx.url` (ya sanitizada) en lugar de construir URLs con parámetros del usuario.
- [ ] Maneja errores locales de formulario (`400`/`422`) en la pantalla correspondiente; reserva `onError` para telemetría y redirecciones globales (`401`/`403`/`503`).

## Siguiente paso

Aprende a validar respuestas en pipeline con [Parseo y Standard Schema v1](./parsing-and-schemas.md).
