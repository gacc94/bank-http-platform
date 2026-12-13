# Error Handlers en `@bank-http/react`

Configura `onError` con una función **`HttpErrorHandler`** o un arreglo ejecutado en paralelo (`Promise.allSettled`) y aislado para observabilidad y reacciones globales sin bloquear la app.

## 1. Separar handlers por responsabilidad

```ts
// infrastructure/http/handlers/analytics-error.handler.ts
import type { HttpErrorHandler } from '@bank-http/react';

export const analyticsErrorHandler: HttpErrorHandler = (error, ctx) => {
    // Nunca envíes `error.details` ni `error.cause` a herramientas externas de analítica
    analytics.trackError('http_error', {
        code: error.code,
        status: error.status ?? 0,
        outcome: error.outcome ?? 'unknown',
        reason: error.reason ?? 'UNSPECIFIED',
        method: ctx?.method,
        endpoint: ctx?.url, // ya sanitizada sin query params
        durationMs: ctx?.durationMs,
        correlationId: error.correlationId,
        serverRequestId: error.serverRequestId,
    });
};
```

```ts
// infrastructure/http/handlers/auth-redirect.handler.ts
import type { HttpErrorHandler } from '@bank-http/react';

export const authRedirectHandler: HttpErrorHandler = (error) => {
    if (error.status === 401 && !window.location.pathname.startsWith('/login')) {
        window.location.assign('/login');
    }
};
```

```ts
// Registro conjunto en createPlatformClient o <HttpPlatformProvider config={...}>
const client = createPlatformClient({
    baseUrl: '/api',
    onError: [analyticsErrorHandler, authRedirectHandler],
});
```

## 2. Manejo de `outcome` y `reason` en componentes React

Los errores locales de formulario o de escritura bancaria (`POST /movements`, `POST /transfers`) se muestran en el componente para preservar el estado del formulario y evitar operaciones duplicadas:

```tsx
import { isHttpError, safe, type HttpError } from '@bank-http/react';

type MovementReason = 'INSUFFICIENT_FUNDS' | 'ACCOUNT_BLOCKED';

async function submitTransfer(payload: CreateMovementInput) {
    const { data, error } = await safe<Movement, MovementReason>(registerMovement(payload));

    if (error) {
        if (error.outcome === 'succeeded') {
            setNotice('Operación realizada; actualiza para ver el detalle.');
            return;
        }
        if (error.outcome === 'unknown') {
            setWarning('Verifica tus movimientos antes de volver a intentar.');
            return;
        }
        setSubmitError(error);
        return;
    }

    onCreated(data);
}
```

- Para reglas de cancelaciones (`ABORTED_ERROR`) y protección de PII en `onError`, ver [Error Handlers en Core](../core/error-handlers.md).

## Siguiente paso

Construye repositorios y hooks validados en [Servicios y Parseo](./services-and-parsing.md).
