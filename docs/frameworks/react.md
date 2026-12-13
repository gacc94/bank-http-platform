# Guía completa de `@bank-http/react`

Referencia detallada del adaptador para React 18 y 19: configuración avanzada (`<HttpPlatformProvider>` y `createPlatformClient`), contratos tipados, validación con **Standard Schema v1**, estado de carga global, hooks reactivos opcionales (`useResource`, `useMutation`) y testing.

> ¿Solo necesitas envolver tu app y hacer peticiones básicas? Ve al [Quick Start de `@bank-http/react`](../../packages/http-react/README.md).

## Configuración avanzada (`createPlatformClient` vs `config`)

Puedes pasar la configuración directamente en `<HttpPlatformProvider config={...}>` o construir un `PlatformClient` externo con `createPlatformClient(...)`:

- **Con `config={...}`**: el provider crea un cliente aislado en el montaje y ejecuta `clear()` automáticamente al desmontarse (ideal para microfrontends y SSR).
- **Con `client={client}`**: el ciclo de vida del cliente lo controla tu aplicación.

```tsx
import {
    HttpPlatformProvider,
    createPlatformClient,
    problemDetailsMapper,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpPlatformInterceptor,
} from '@bank-http/react';

const authInterceptor: HttpPlatformInterceptor = (req, next) => {
    const token = authStore.getToken();
    return token ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } }) : next(req);
};

const serviceUnavailableMapper: HttpErrorMapper = (error) =>
    error.status === 503 ? error.with({ message: 'Servicio temporalmente no disponible.' }) : error;

const authRedirectHandler: HttpErrorHandler = (error) => {
    if (error.status === 401) window.location.assign('/login');
};

const telemetryHandler: HttpErrorHandler = (error, ctx) => {
    telemetry.captureException(error, {
        code: error.code,
        status: error.status,
        outcome: error.outcome,
        reason: error.reason,
        endpoint: ctx?.url,
        correlationId: error.correlationId,
    });
};

const client = createPlatformClient({
    baseUrl: '/api',
    timeoutMs: 8_000,
    deadlineMs: 20_000,
    headers: { 'X-Channel': 'web' },
    retry: { maxAttempts: 2, baseDelayMs: 300 },
    interceptors: [authInterceptor],
    errorMapper: [problemDetailsMapper, serviceUnavailableMapper],
    onError: [authRedirectHandler, telemetryHandler],
});

export function App() {
    return (
        <HttpPlatformProvider client={client}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

### Interceptores dinámicos en componentes (`useEffect`)

```tsx
import { useApiClient } from '@bank-http/react';
import { useEffect } from 'react';

export function useTraceHeader(traceId: string) {
    const api = useApiClient();

    useEffect(() => {
        return api.interceptors.use((req, next) =>
            next({ ...req, headers: { ...req.headers, 'X-Trace-Id': traceId } }),
        );
    }, [api, traceId]);
}
```

## Validación de respuestas (`parse` + Standard Schema v1)

`options.parse` en `api.get/post/...`, `useResource` y `useMutation` acepta funciones síncronas `(raw: unknown) => T` o cualquier esquema **Standard Schema v1**:

- **Directo**: **Zod** (`3.24+` / `v4`, recomendado `zod/mini` para mantener el bundle ligero), **Valibot** (`v1+`) y **ArkType** (`v2+`).
- **Con adaptador de la librería**: **Effect Schema** mediante `Schema.standardSchemaV1(schema)`.

```tsx
import { encodePath, useApiClient } from '@bank-http/react';
import * as z from 'zod/mini';

const AccountSchema = z.object({
    id: z.string(),
    alias: z.string(),
    balance: z.number(),
});

export function useAccountsApi() {
    const api = useApiClient();

    return {
        getById: async (id: string, signal?: AbortSignal) => {
            const { data } = await api.get(encodePath`/accounts/${id}`, {
                signal,
                parse: AccountSchema, // infiere `data` automáticamente
            });
            return data;
        },
    };
}
```

> En `useResource`, los parsers y schemas declarados _inline_ dentro del render se estabilizan automáticamente para no invalidar la vista memoizada ni disparar re-fetches innecesarios.

## Estado de carga global (`useHttpLoading`)

```tsx
import { useHttpLoading } from '@bank-http/react';

export function GlobalLoadingBar() {
    const isLoading = useHttpLoading();
    if (!isLoading) return null;
    return <div aria-busy="true">Cargando...</div>;
}
```

Para excluir una petición silenciosa del indicador global, pasa `{ trackLoading: false }`.

## Capa reactiva opcional con Hooks (`useResource` y `useMutation`)

### Lectura reactiva (`useResource`)

```tsx
import { encodePath, useResource, type HttpErrorCode } from '@bank-http/react';
import { useState } from 'react';

const ERROR_MESSAGES: Partial<Record<HttpErrorCode, string>> = {
    NETWORK_ERROR: 'Sin conexión. Verifica tu red e intenta nuevamente.',
    TIMEOUT_ERROR: 'La solicitud tardó demasiado. Intenta nuevamente.',
};

export function AccountDetail({ accountId }: { accountId: string }) {
    const [typeFilter, setTypeFilter] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

    const account = useResource(encodePath`/accounts/${accountId}`, { parse: AccountSchema });
    const movements = useResource({ url: '/movements', params: { type: typeFilter } }, { parse: MovementsSchema });

    if (account.isLoading) return <p>Cargando...</p>;
    if (account.error) {
        return (
            <div>
                <p>
                    {ERROR_MESSAGES[account.error.code] ?? 'No pudimos cargar la información.'} (Ref:{' '}
                    {account.error.correlationId})
                </p>
                <button type="button" onClick={() => void account.reload()}>
                    Reintentar
                </button>
            </div>
        );
    }

    return (
        <section>
            <h2>{account.data?.alias}</h2>
            <p>Movimientos: {movements.data?.length ?? 0}</p>
            <button type="button" onClick={() => setTypeFilter('CREDIT')}>
                Solo créditos
            </button>
        </section>
    );
}
```

### Mutaciones (`useMutation`) y limpieza de sesión (`usePlatformClient`)

```tsx
import { useMutation, usePlatformClient } from '@bank-http/react';

const createMovement = useMutation({
    request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
    parse: MovementSchema,
    invalidates: ['/accounts', '/movements'],
    onSuccess: (created) => onCreated(created.id),
});

// En logout:
const platform = usePlatformClient();
platform.clear();
```

## Errores (`HttpError`) y `safe()`

Todos los detalles de la taxonomía (`code`, `outcome`, `reason`, `isAuthError`, `isValidationError`, `problemDetailsMapper`, `safe()`) están documentados en la [Guía completa de `@bank-http/core`](./core.md#manejo-de-errores-httperror) y se re-exportan directamente desde `@bank-http/react`.

## Testing

Inyecta un `HttpTransport` en memoria con `renderHook`:

```tsx
import { HttpPlatformProvider, useApiClient, type HttpTransport } from '@bank-http/react';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

const mockTransport: HttpTransport = {
    send: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
    }),
};

const wrapper = ({ children }: { children: ReactNode }) => (
    <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: mockTransport }}>
        {children}
    </HttpPlatformProvider>
);

const { result } = renderHook(() => useApiClient(), { wrapper });
const { data } = await result.current.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```
