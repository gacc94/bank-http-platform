# Error Handlers en `@bank-http/angular`

Registra observadores globales con `withHttpErrorHandler(...)` (acepta una función o un arreglo). Cada observador se tipa con **`HttpErrorHandler`** y corre en paralelo (`Promise.allSettled`) dentro del contexto de inyección de Angular.

## Regla de separación de responsabilidades

- **Analytics (GA4 / Adobe)** → handler dedicado con campos seguros (sin PII).
- **Redirecciones globales (`401`, `403`, `503`)** → handler dedicado con `inject(Router)` y guarda anti-bucle.
- **Errores locales (`400`, `422`, `INSUFFICIENT_FUNDS`, `outcome: 'unknown'`)** → se muestran en el componente actual (`resource.error()` / `try-catch`) para no perder el formulario.

## 1. Handler de Analytics (GA4 / Adobe Analytics)

```ts
// infrastructure/http/handlers/analytics-error.handler.ts
import { inject } from '@angular/core';
import type { HttpErrorHandler } from '@bank-http/angular';

import { AnalyticsService } from '../../analytics/analytics.service';

export const analyticsErrorHandler: HttpErrorHandler = (error, ctx) => {
    const analytics = inject(AnalyticsService);

    // Solo metadatos seguros (nunca envíes `error.details` ni `error.cause`)
    analytics.trackError('http_error', {
        code: error.code,
        status: error.status ?? 0,
        outcome: error.outcome ?? 'unknown',
        reason: error.reason ?? 'UNSPECIFIED',
        method: ctx?.method,
        endpoint: ctx?.url, // ya sanitizada sin query string
        durationMs: ctx?.durationMs,
        correlationId: error.correlationId,
        serverRequestId: error.serverRequestId,
    });
};
```

## 2. Handler de navegación por error global

```ts
// infrastructure/http/handlers/navigation-error.handler.ts
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import type { HttpErrorHandler } from '@bank-http/angular';

const ERROR_ROUTE_BY_STATUS: Readonly<Record<number, string>> = {
    401: '/login',
    403: '/error/sin-permisos',
    503: '/error/mantenimiento',
};

export const navigationErrorHandler: HttpErrorHandler = (error) => {
    const router = inject(Router);
    const targetRoute = error.status !== undefined ? ERROR_ROUTE_BY_STATUS[error.status] : undefined;

    if (targetRoute && !router.url.startsWith(targetRoute)) {
        void router.navigate([targetRoute], {
            state: { correlationId: error.correlationId, code: error.code },
        });
    }
};
```

## 3. Registro en `provideHttpPlatform`

```ts
provideHttpPlatform(
    { baseUrl: '/api' },
    withHttpErrorHandler([
        analyticsErrorHandler, // si GA/Adobe falla o un ad-blocker lo bloquea...
        navigationErrorHandler, // ...la redirección se ejecuta igual sin retraso
    ]),
);
```

> Las cancelaciones inofensivas (`ABORTED_ERROR` en `GET` al cambiar de ruta) se suprimen automáticamente para no ensuciar analítica; las cancelaciones en vuelo de `POST`/`PATCH` sí se reportan. Ver [Error Handlers en Core](../core/error-handlers.md).

## Siguiente paso

Construye servicios y repositorios validados en [Servicios y Parseo](./services-and-parsing.md).
