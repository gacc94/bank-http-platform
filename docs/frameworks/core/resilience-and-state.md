# Resiliencia, Estado y Testing en `@bank-http/core`

Guía de políticas de reintento, estado de carga global, capa opcional de caché (`PlatformClient`) y testing determinista sin mockear `globalThis.fetch`.

## 1. Reintentos (`retry`), `Retry-After` e `Idempotency-Key`

Por defecto solo se reintentan errores transitorios (`NETWORK_ERROR`, `TIMEOUT_ERROR` por intento, `408`, `429`, `502`, `503`, `504`) en **métodos idempotentes** (`GET`, `PUT`, `DELETE`).

```ts
// Configuración global con backoff exponencial + full jitter
const api = createApiClient({
    baseUrl: '/api',
    timeoutMs: 8_000,
    deadlineMs: 20_000,
    retry: { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 5_000 },
});

// Habilitar reintento seguro en POST (genera y reutiliza `Idempotency-Key` entre intentos):
await api.post('/transfers', dto, {
    retry: { maxAttempts: 2, retryOnNonIdempotent: true },
});

// Desactivar reintentos en una llamada puntual:
await api.get('/health', { retry: false });
```

- Si el servidor devuelve `Retry-After` mayor a `maxDelayMs` o al presupuesto restante de `deadlineMs`, el reintento se detiene de inmediato.
- Los errores con `outcome: 'succeeded'` o `code: 'REQUEST_ERROR'` **nunca** se reintentan, incluso con un `shouldRetry` personalizado.

## 2. Estado de carga (`api.loading`)

`LoadingManager` rastrea peticiones concurrentes sin parpadeos:

```ts
const unsubscribe = api.loading.subscribe(() => {
    const { isLoading, pendingCount } = api.loading.getSnapshot();
    renderSpinner(isLoading, pendingCount);
});

// Excluir peticiones en segundo plano (polling / métricas):
await api.post('/metrics', payload, { trackLoading: false });
```

## 3. Caché, deduplicación y mutaciones (`createPlatformClient`)

`PlatformClient` envuelve un `ApiClient` con caché en memoria por instancia (sin singletons globales), deduplicación en vuelo, invalidación por prefijo y GC automático de entradas sin observadores:

```ts
import { createPlatformClient } from '@bank-http/core';

const platform = createPlatformClient({
    baseUrl: '/api',
    cacheGcTimeMs: 300_000, // 5 min por defecto
});

// Recurso compartido (deduplica requests concurrentes y memoiza la vista por parser/schema)
const accounts = platform.resource('/accounts', { parse: AccountsSchema });
const unsubscribe = accounts.subscribe(() => {
    console.log(accounts.getSnapshot());
});
await accounts.fetch();

// Mutación declarativa con invalidación automática de caché
const createMovement = platform.mutation({
    request: (body: CreateMovementDto) => ({ url: '/movements', method: 'POST', body }),
    parse: MovementSchema,
    invalidates: ['/accounts', '/movements'],
});
await createMovement.mutateAsync(dto);

// Higiene de sesión en logout: cancela peticiones en vuelo y limpia caché
platform.clear();
unsubscribe();
```

## 4. Testing con `HttpTransport` en memoria

Inyecta un `transport` determinista sin parchear `globalThis.fetch`:

```ts
import { createApiClient, type HttpTransport } from '@bank-http/core';

const mockTransport: HttpTransport = {
    send: async (req) => ({
        status: 200,
        ok: true,
        headers: new Headers({ 'x-request-id': 'srv-1' }),
        data: [{ id: 'acc-1', alias: 'Cuenta Sueldo', url: req.url }],
    }),
};

const api = createApiClient({
    baseUrl: 'http://bank.local/api',
    transport: mockTransport,
});

const { data } = await api.get<Account[]>('/accounts');
```

## Volver al índice

Regresa al [Índice de `@bank-http/core`](./README.md).
