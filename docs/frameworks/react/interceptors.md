# Interceptores en `@bank-http/react`

Los interceptores en React implementan el contrato **`HttpPlatformInterceptor`** y pueden registrarse tanto de forma **estática** (en `createPlatformClient` / `<HttpPlatformProvider config>`) como **dinámica** dentro de componentes con `useEffect`.

## 1. Interceptor de autenticación (factory con dependencia externa)

```ts
// infrastructure/http/interceptors/auth.interceptor.ts
import type { HttpPlatformInterceptor } from '@bank-http/react';

export function createAuthInterceptor(getToken: () => string | null): HttpPlatformInterceptor {
    return (req, next) => {
        const token = getToken();
        if (!token) {
            return next(req);
        }

        return next({
            ...req,
            headers: {
                ...req.headers,
                Authorization: `Bearer ${token}`,
            },
        });
    };
}
```

## 2. Patrón avanzado: refresh de token en `401`

```ts
// infrastructure/http/interceptors/refresh.interceptor.ts
import { isHttpError, type HttpPlatformInterceptor } from '@bank-http/react';

export function createRefreshInterceptor(refreshToken: () => Promise<string>): HttpPlatformInterceptor {
    return async (req, next) => {
        try {
            return await next(req);
        } catch (error) {
            if (!isHttpError(error) || error.status !== 401 || req.headers['X-Retry-After-Refresh']) {
                throw error;
            }

            const freshToken = await refreshToken();
            return next({
                ...req,
                headers: {
                    ...req.headers,
                    Authorization: `Bearer ${freshToken}`,
                    'X-Retry-After-Refresh': '1',
                },
            });
        }
    };
}
```

## 3. Registro estático en el cliente

```ts
const client = createPlatformClient({
    baseUrl: '/api',
    interceptors: [
        timingInterceptor,
        createRefreshInterceptor(() => authStore.refresh()),
        createAuthInterceptor(() => authStore.getToken()),
    ],
});
```

## 4. Registro dinámico por ciclo de vida de componente (`useEffect`)

`api.interceptors.use(...)` devuelve una función de limpieza idempotente pensada para `useEffect`:

```tsx
import { useApiClient } from '@bank-http/react';
import { useEffect } from 'react';

export function useCorrelationTrace(traceId: string) {
    const api = useApiClient();

    useEffect(() => {
        return api.interceptors.use((req, next) =>
            next({ ...req, headers: { ...req.headers, 'X-Trace-Id': traceId } }),
        );
    }, [api, traceId]);
}
```

- Para el detalle completo del patrón cebolla e inmutabilidad, ver [Interceptores en Core](../core/interceptors.md).

## Siguiente paso

Aprende a traducir errores de negocio en [Error Mappers](./error-mappers.md).
