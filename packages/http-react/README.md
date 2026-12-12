# @bank-http/react

Adaptador de [`@bank-http/core`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-core#readme) para React 18 y 19 mediante `<HttpPlatformProvider>`, `useApiClient`, `useHttpLoading` y hooks reactivos opcionales (`useResource`, `useMutation`) basados en `useSyncExternalStore`.

## Instalación

**npm**

```bash
npm install @bank-http/react
```

**pnpm**

```bash
pnpm add @bank-http/react
```

**yarn**

```bash
yarn add @bank-http/react
```

> Requiere `react >= 18.0.0`. `@bank-http/core` se instala como dependencia y sus símbolos públicos se re-exportan desde `@bank-http/react`.

## Quick Start

### 1. Envolver la aplicación con `<HttpPlatformProvider>`

```tsx
import { HttpPlatformProvider } from '@bank-http/react';

export function App() {
    return (
        <HttpPlatformProvider config={{ baseUrl: 'http://localhost:3001/api' }}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

### 2. Consumir endpoints con `useApiClient()`

```tsx
import { encodePath, isHttpError, useApiClient } from '@bank-http/react';

export function useBankingApi() {
    const api = useApiClient();

    return {
        getAccounts: async (status?: string): Promise<Account[]> => {
            const { data } = await api.get('/accounts', {
                params: { status },
                parse: parseAccounts,
            });
            return data;
        },

        createMovement: async (payload: CreateMovementDto): Promise<Movement> => {
            const { data } = await api.post<Movement, CreateMovementDto>('/movements', payload, {
                parse: parseMovement,
            });
            return data;
        },

        updateAlias: async (id: string, alias: string): Promise<Account> => {
            const { data } = await api.put<Account>(encodePath`/accounts/${id}`, { alias });
            return data;
        },

        deleteMovement: async (id: string): Promise<void> => {
            try {
                await api.delete<void>(encodePath`/movements/${id}`);
            } catch (err) {
                if (isHttpError(err) && err.status === 404) return;
                throw err;
            }
        },
    };
}
```

### 3. Estado de carga global (`useHttpLoading`)

```tsx
import { useHttpLoading } from '@bank-http/react';

export function GlobalLoadingBar() {
    const isLoading = useHttpLoading();
    if (!isLoading) return null;
    return <div aria-busy="true">Cargando...</div>;
}
```

Para excluir una petición del indicador global, pasa `{ trackLoading: false }`.

## Configuración avanzada

Crea el cliente con `createPlatformClient(...)` (o pasa `config={...}` directo a `<HttpPlatformProvider>`) para configurar interceptores, reintentos, una o varias funciones en `errorMapper` y uno o varios observadores en `onError`:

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
    telemetry.captureException(error, { url: ctx?.url, reason: error.reason });
};

const client = createPlatformClient({
    baseUrl: 'http://localhost:3001/api',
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

- Con `config={...}`, el provider crea su propio cliente y ejecuta `clear()` al desmontarse.
- Con `client={client}`, el ciclo de vida lo controla la aplicación.

## Errores (`HttpError`)

| `HttpError.code`    | Causa                                                                            | `HttpError.outcome`                        | Reintentable                                                             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `REQUEST_ERROR`     | Error de construcción cliente (URL/origen, traversal, headers, JSON, Web Crypto) | `'not_sent'`                               | No                                                                       |
| `NETWORK_ERROR`     | Error de red o transporte (o corte al leer body de `2xx`)                        | `'unknown'` / `'succeeded'`                | Sí en métodos idempotentes o con `Idempotency-Key` (No si `2xx`)         |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                              | `'unknown'` / `'succeeded'`                | Sí (intento idempotente / `Idempotency-Key`) / No (`deadlineMs` o `2xx`) |
| `ABORTED_ERROR`     | Cancelación vía `AbortSignal` (`onError` solo en `POST`/`PATCH` en vuelo)        | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx`                                                                 | `'rejected'` (`408`: `'unknown'`)          | Solo `408` y `429` (idempotentes o con `Idempotency-Key`)                |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (mensajes internos enmascarados)                                | `'unknown'` (`501`/`503`: `'rejected'`)    | `502`, `503` y `504` (idempotentes o con `Idempotency-Key`)              |
| `PARSE_ERROR`       | JSON inválido en `2xx` o excepción en `parse`                                    | `'succeeded'`                              | No                                                                       |
| `UNKNOWN_ERROR`     | Error no clasificado (mensaje genérico; original en `cause`)                     | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |

## Capa reactiva con Hooks (opcional)

### Lectura reactiva (`useResource`)

> `parse` acepta funciones síncronas `(raw: unknown) => T` o cualquier esquema **Standard Schema v1** directamente (**Zod** `3.24+`/`v4`, **Valibot** `v1+`, **ArkType** `v2+`, o **Effect** mediante `Schema.standardSchemaV1(schema)`), con inferencia automática de `data`.

```tsx
import { encodePath, useResource, type HttpErrorCode } from '@bank-http/react';
import { useState } from 'react';

const ERROR_MESSAGES: Partial<Record<HttpErrorCode, string>> = {
    NETWORK_ERROR: 'Sin conexión. Verifica tu red e intenta nuevamente.',
    TIMEOUT_ERROR: 'La solicitud tardó demasiado. Intenta nuevamente.',
};

export function AccountDetail({ accountId }: { accountId: string }) {
    const [typeFilter, setTypeFilter] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

    const account = useResource<Account>(encodePath`/accounts/${accountId}`);
    const movements = useResource({ url: '/movements', params: { type: typeFilter } }, { parse: parseMovements });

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

### Mutaciones (`useMutation`) y limpieza de caché (`usePlatformClient`)

```tsx
const createMovement = useMutation({
    request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
    parse: parseMovement,
    invalidates: ['/movements'],
    onSuccess: (created) => onCreated(created.id),
});

// En logout:
const platform = usePlatformClient();
platform.clear();
```

## Testing

```tsx
import { HttpPlatformProvider, useApiClient, type HttpTransport } from '@bank-http/react';
import { renderHook } from '@testing-library/react';

const mockTransport: HttpTransport = {
    send: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
    }),
};

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: mockTransport }}>
        {children}
    </HttpPlatformProvider>
);

const { result } = renderHook(() => useApiClient(), { wrapper });
const { data } = await result.current.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```

## Compatibilidad

| Paquete / Runtime | Versión soportada |
| ----------------- | ----------------- |
| `react`           | `>= 18.0.0`       |
| `@bank-http/core` | Misma versión     |
| Node.js           | `>= 20.0.0`       |
