# @bank/http-core

Núcleo **100% agnóstico de frameworks** (0 dependencias runtime) para estandarizar consumo REST, manejo centralizado de errores, resiliencia, estados de carga y estado asíncrono observable en aplicaciones bancarias.

> Si trabajas en Angular o React, instala preferentemente `@bank/http-angular` o `@bank/http-react`. Instala `@bank/http-core` directamente cuando construyas un nuevo adaptador o consumas la librería desde Vanilla TS, Web Components o Node/SSR.

## Uso rápido

```ts
import { createPlatformClient, isHttpError } from '@bank/http-core';

const client = createPlatformClient({
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'web' },
    retry: { maxAttempts: 2 },
    interceptors: [
        (req, next) =>
            next({
                ...req,
                headers: { ...req.headers, Authorization: 'Bearer demo-token' },
            }),
    ],
    onError: (error) => console.error(`[${error.code}]`, error.status, error.message),
});

try {
    const response = await client.http.get<Account[]>('/accounts');
    console.log(response.data, response.correlationId);
} catch (error) {
    if (isHttpError(error)) {
        console.error(error.code, error.retryable, error.details);
    }
}
```

## Capacidades principales

- **Operaciones REST tipadas:** `get`, `post`, `put`, `delete` y `request` sobre `fetch` nativo tras el puerto `HttpTransport`.
- **Pipeline de interceptores middleware:** firma `(req, next) => Promise<HttpResponse>` para autenticación, trazabilidad, telemetría o recuperación de errores.
- **Errores normalizados (`HttpError`):** taxonomía uniforme (`NETWORK_ERROR`, `TIMEOUT_ERROR`, `ABORTED_ERROR`, `HTTP_CLIENT_ERROR`, `HTTP_SERVER_ERROR`, `PARSE_ERROR`, `UNKNOWN_ERROR`) con `isHttpError` y `errorMapper`.
- **Resiliencia bancaria:** timeout combinado con `AbortSignal` externo y retry con backoff exponencial solo en errores transitorios y métodos idempotentes (`GET`, `PUT`, `DELETE`) por defecto.
- **Estado observable agnóstico (`Subscribable`):** `LoadingManager`, `Resource<T>`, `Mutation<TVars, TData>` y `PlatformClient` con snapshots inmutables compatibles con Signals y `useSyncExternalStore`.

## Scripts

```bash
pnpm --filter @bank/http-core build
pnpm --filter @bank/http-core lint
pnpm --filter @bank/http-core typecheck
pnpm --filter @bank/http-core test
pnpm --filter @bank/http-core test:coverage
pnpm --filter @bank/http-core test:build
```
