# Interceptores en `@bank-http/core`

Los interceptores envuelven cada petición HTTP con el patrón **cebolla (_Onion / Chain of Responsibility_)**: una sola función `(req, next)` controla tanto la petición saliente como la respuesta entrante o la recuperación de errores.

## Contrato y orden de ejecución

```ts
import type { HttpInterceptor } from '@bank-http/core';
```

Si registras `[A, B]`, el flujo real es:

```text
Request  ──► A (antes) ──► B (antes) ──► retry + transport
Response ◄── A (después) ◄── B (después) ◄── respuesta / error
```

- **A la ida**: orden de registro (`A → B`).
- **A la vuelta**: orden inverso (`B → A`).
- **Inmutabilidad**: `NormalizedRequest` es `readonly`. Clona solo cuando modificas campos (`{ ...req, headers: { ...req.headers, ... } }`); si no cambias nada, devuelve `next(req)` directamente.

## 1. Interceptor de autenticación

```ts
import type { HttpInterceptor } from '@bank-http/core';

export const authInterceptor: HttpInterceptor = async (req, next) => {
    const token = await tokenProvider.getAccessToken();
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
```

## 2. Interceptor de métricas / logging (ida y vuelta)

```ts
import type { HttpInterceptor } from '@bank-http/core';

export const timingInterceptor: HttpInterceptor = async (req, next) => {
    const startedAt = performance.now();
    const response = await next(req);
    const elapsedMs = Math.round(performance.now() - startedAt);

    metrics.recordLatency(req.method, req.url, response.status, elapsedMs);
    return response;
};
```

## 3. Patrón avanzado: refresh de token en `401`

Gracias a la inmutabilidad de `req`, re-invocar `next(...)` tras refrescar el token parte siempre de una petición limpia:

```ts
import { isHttpError, type HttpInterceptor } from '@bank-http/core';

export const refreshTokenInterceptor: HttpInterceptor = async (req, next) => {
    try {
        return await next(req);
    } catch (error) {
        if (!isHttpError(error) || error.status !== 401 || req.headers['X-Retry-After-Refresh']) {
            throw error;
        }

        const freshToken = await authClient.refreshAccessToken();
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
```

> Si el servidor ya devolvió `2xx` y un interceptor falla después de `await next(req)` al procesar la respuesta, el core preserva `outcome: 'succeeded'` para que la UI no invite a duplicar la operación.

## 4. Registro estático vs dinámico

```ts
import { createApiClient } from '@bank-http/core';

// Registro estático en la creación del cliente
export const api = createApiClient({
    baseUrl: '/api',
    interceptors: [timingInterceptor, refreshTokenInterceptor, authInterceptor],
});

// Registro dinámico (devuelve una función de limpieza idempotente)
const unsubscribe = api.interceptors.use((req, next) =>
    next({ ...req, headers: { ...req.headers, 'X-Session-Trace': traceId } }),
);

// Al cerrar sesión o desmontar un módulo:
unsubscribe();
```

## Buenas prácticas

- [ ] No mutes `req` ni `req.headers` _in-place_; crea copias superficiales solo cuando cambies valores.
- [ ] Usa un flag de guarda (`X-Retry-After-Refresh`) al reintentar `401` para evitar bucles infinitos.
- [ ] No uses interceptores para traducir mensajes de UI ni disparar analytics globales: para eso existen [Error Mappers](./error-mappers.md) y [Error Handlers](./error-handlers.md).

## Siguiente paso

Aprende a enriquecer errores de negocio en [Error Mappers](./error-mappers.md).
