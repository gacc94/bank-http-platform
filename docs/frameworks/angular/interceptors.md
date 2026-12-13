# Interceptores en `@bank-http/angular`

Registra interceptores con `withHttpInterceptors(...)` (acepta una función única o un arreglo). Cada interceptor se tipa con **`HttpPlatformInterceptor`** y corre dentro del contexto de inyección de Angular.

## 1. Interceptor de autenticación con `inject()`

```ts
// infrastructure/http/interceptors/auth.interceptor.ts
import { inject } from '@angular/core';
import type { HttpPlatformInterceptor } from '@bank-http/angular';

import { AuthStore } from '../../auth/auth.store';

export const authInterceptor: HttpPlatformInterceptor = (req, next) => {
    const token = inject(AuthStore).accessToken();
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

## 2. Patrón avanzado: interceptor asíncrono con refresh `401`

> **Regla crítica de Angular DI**: captura todos los servicios con `inject(...)` **antes** del primer `await`.

```ts
// infrastructure/http/interceptors/refresh-token.interceptor.ts
import { inject } from '@angular/core';
import { isHttpError, type HttpPlatformInterceptor } from '@bank-http/angular';

import { AuthService } from '../../auth/auth.service';

export const refreshTokenInterceptor: HttpPlatformInterceptor = async (req, next) => {
    // ✅ Captura síncrona antes de cualquier `await`
    const auth = inject(AuthService);

    try {
        return await next(req);
    } catch (error) {
        if (!isHttpError(error) || error.status !== 401 || req.headers['X-Retry-After-Refresh']) {
            throw error;
        }

        const freshToken = await auth.refreshToken();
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

## 3. Registrar múltiples interceptores

```ts
provideHttpPlatform(
    { baseUrl: '/api' },
    withHttpInterceptors([timingInterceptor, refreshTokenInterceptor, authInterceptor]),
);
```

- Se ejecutan en orden cebolla: a la ida `timing → refresh → auth`; a la vuelta `auth → refresh → timing`.
- También puedes combinar varias llamadas a `withHttpInterceptors(...)` (por ejemplo, desde un helper de módulo compartido y otro de la app); se concatenan en orden de registro.
- Para profundizar en inmutabilidad y `api.interceptors.use()`, consulta [Interceptores en Core](../core/interceptors.md).

## Siguiente paso

Aprende a traducir errores de negocio en [Error Mappers](./error-mappers.md).
