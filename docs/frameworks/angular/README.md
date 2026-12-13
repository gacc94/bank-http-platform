# Documentación de `@bank-http/angular`

`@bank-http/angular` integra `@bank-http/core` con Angular 20+ (standalone, DI funcional, Signals y _zoneless_) mediante `provideHttpPlatform(...)`, features `withHttp*` y primitivas `inject*`.

> ¿Buscas solo instalación y un servicio `GET`/`POST` mínimo? Ve al [Quick Start](../../../packages/http-angular/README.md).

## Guías

| Guía                                            | Qué cubre                                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Interceptores](./interceptors.md)              | `withHttpInterceptors`, `HttpPlatformInterceptor`, uso seguro de `inject()` y refresh `401`.                                 |
| [Error Mappers](./error-mappers.md)             | `withHttpErrorMapper`, `HttpErrorMapper`, `problemDetailsMapper`, diccionarios de dominio y DI.                              |
| [Error Handlers](./error-handlers.md)           | `withHttpErrorHandler`, `HttpErrorHandler`, Analytics (GA4/Adobe) y redirecciones con `Router`.                              |
| [Servicios y Parseo](./services-and-parsing.md) | Repositorios con `injectApiClient`, `encodePath`, `AbortSignal` y Standard Schema v1 (`zod/mini`, Valibot, ArkType, Effect). |
| [Signals y Testing](./signals-and-testing.md)   | `injectHttpLoading`, `injectResource`, `injectMutation`, `injectPlatformClient` (`clear()`) y testing con `TestBed`.         |

## Configuración completa en `app.config.ts`

Los features usan prefijo `withHttp*` para convivir sin colisiones con `@angular/common/http`:

```ts
import type { ApplicationConfig } from '@angular/core';
import {
    problemDetailsMapper,
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
} from '@bank-http/angular';

import { analyticsErrorHandler } from './infrastructure/http/handlers/analytics-error.handler';
import { navigationErrorHandler } from './infrastructure/http/handlers/navigation-error.handler';
import { authInterceptor } from './infrastructure/http/interceptors/auth.interceptor';
import { bankingErrorMapper } from './infrastructure/http/mappers/banking-error.mapper';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform(
            {
                baseUrl: '/api',
                timeoutMs: 8_000,
                deadlineMs: 20_000,
                headers: { 'X-Channel': 'web' },
            },
            withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([authInterceptor]),
            withHttpErrorMapper([problemDetailsMapper, bankingErrorMapper]),
            withHttpErrorHandler([analyticsErrorHandler, navigationErrorHandler]),
        ),
    ],
};
```

### Reglas clave del adaptador Angular

| Regla                          | Detalle                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orden del pipeline             | Fijo: `interceptores → retry → transport → parse → errorMapper → onError`.                                                                                        |
| Contexto de inyección          | Cada callback corre dentro del `EnvironmentInjector`: invoca `inject(...)` de forma **síncrona** antes del primer `await`.                                        |
| Limpieza en SSR / rutas _lazy_ | Al destruirse el `EnvironmentInjector`, `provideHttpPlatform` ejecuta `client.clear()` automáticamente.                                                           |
| Múltiples backends             | Usa `allowedOrigins` si comparten auth, o registra otro `provideHttpPlatform(...)` en el `providers` de una ruta _lazy_ (o un `InjectionToken` dedicado).         |
| Re-exports curados             | Todos los tipos y helpers del core (`HttpError`, `safe`, `isAuthError`, `problemDetailsMapper`, `StandardSchemaV1`, etc.) se importan desde `@bank-http/angular`. |

## Siguiente paso

Empieza configurando middlewares con DI en [Interceptores](./interceptors.md).
