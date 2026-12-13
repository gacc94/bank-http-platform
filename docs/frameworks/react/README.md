# Documentación de `@bank-http/react`

`@bank-http/react` integra `@bank-http/core` con React 18 y 19 mediante `<HttpPlatformProvider>`, `useApiClient`, `useHttpLoading` y hooks reactivos basados en `useSyncExternalStore`.

> ¿Buscas solo instalación y un `GET`/`POST` mínimo? Ve al [Quick Start](../../../packages/http-react/README.md).

## Guías

| Guía                                                | Qué cubre                                                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Interceptores](./interceptors.md)                  | `HttpPlatformInterceptor` en `createPlatformClient` / `config` y registro dinámico con `useEffect`.                                  |
| [Error Mappers](./error-mappers.md)                 | `HttpErrorMapper`, `problemDetailsMapper`, cadenas en arreglo y diccionarios de negocio.                                             |
| [Error Handlers](./error-handlers.md)               | `HttpErrorHandler` en paralelo (Analytics + redirección global), manejo local en UI y `safe()`.                                      |
| [Servicios y Parseo](./services-and-parsing.md)     | Repositorios/hooks con `useApiClient`, `encodePath`, Standard Schema v1 (`zod/mini`, Valibot, ArkType, Effect) y estabilidad inline. |
| [Hooks reactivos y Testing](./hooks-and-testing.md) | `useHttpLoading`, `useResource`, `useMutation`, `usePlatformClient` (`clear()`) y testing con `renderHook`.                          |

## Configuración completa: `client` vs `config`

| Prop de `<HttpPlatformProvider>` | Quién controla el ciclo de vida                                               | Cuándo usarla                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `config={{ ... }}`               | El propio provider (crea el cliente al montar y llama `clear()` al desmontar) | Microfrontends, subárboles independientes, SSR y tests.                         |
| `client={client}`                | Tu aplicación (`createPlatformClient(...)`)                                   | Cuando compartes la instancia fuera de React o en factories de infraestructura. |

```tsx
// infrastructure/http/platform-client.factory.ts
import { HttpPlatformProvider, createPlatformClient, problemDetailsMapper } from '@bank-http/react';

import { analyticsErrorHandler } from './handlers/analytics-error.handler';
import { authRedirectHandler } from './handlers/auth-redirect.handler';
import { authInterceptor } from './interceptors/auth.interceptor';
import { bankingErrorMapper } from './mappers/banking-error.mapper';

export const platformClient = createPlatformClient({
    baseUrl: '/api',
    timeoutMs: 8_000,
    deadlineMs: 20_000,
    headers: { 'X-Channel': 'web-react' },
    retry: { maxAttempts: 2, baseDelayMs: 300 },
    interceptors: [authInterceptor],
    errorMapper: [problemDetailsMapper, bankingErrorMapper],
    onError: [analyticsErrorHandler, authRedirectHandler],
});

export function App() {
    return (
        <HttpPlatformProvider client={platformClient}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

> Nunca hay singletons globales: múltiples `<HttpPlatformProvider>` hermanos o anidados permanecen completamente aislados (útil para múltiples backends o microfrontends).

## Siguiente paso

Empieza configurando middlewares HTTP en [Interceptores](./interceptors.md).
