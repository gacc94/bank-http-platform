# @bank/http-react

Adaptador delgado basado en **React Context y `useSyncExternalStore`** para consumir la capa HTTP estandarizada de `@bank/http-core` en aplicaciones React **18 y 19** (compatible con Concurrent Rendering y `StrictMode`).

---

## Instalación

```bash
# npm
npm install @bank/http-react

# pnpm
pnpm add @bank/http-react

# yarn
yarn add @bank/http-react
```

> Si consumes el paquete desde un registro privado corporativo, configura el scope `@bank` en tu `.npmrc`:
>
> ```ini
> @bank:registry=https://registry.example.internal/npm/
> ```
>
> `@bank/http-core` se instala automáticamente como dependencia y `react >= 18.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` desde `@bank/http-react` para evitar copias duplicadas.

---

## Quick Start

### 1. Envolver tu aplicación con `<HttpPlatformProvider>`

```tsx
import { HttpPlatformProvider } from '@bank/http-react';

export function App() {
    return (
        <HttpPlatformProvider config={{ baseUrl: 'http://localhost:3001/api' }}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

### 2. Consumir endpoints con `useApiClient()`

`useApiClient()` expone el cliente HTTP base (`get`, `post`, `put`, `delete`, `request`) **sin caché ni estado implícito**. Cada llamada devuelve `HttpPlatformResponse<T>` (`data`, `status`, `headers`, `durationMs`, `correlationId`) y normaliza cualquier fallo a `HttpError`:

```tsx
import { isHttpError, useApiClient } from '@bank/http-react';

export function useBankingApi() {
    const api = useApiClient();

    return {
        // GET (con query params opcionales; valores undefined se omiten)
        getMovements: async (type?: 'DEBIT' | 'CREDIT'): Promise<Movement[]> => {
            const { data } = await api.get<Movement[]>('/movements', { params: { type } });
            return data;
        },

        // POST (con acceso opcional a metadatos como correlationId o status)
        createMovement: async (payload: CreateMovementDto) => {
            const res = await api.post<Movement, CreateMovementDto>('/movements', payload);
            return { movement: res.data, correlationId: res.correlationId };
        },

        // PUT
        updateAccountAlias: async (accountId: string, alias: string): Promise<Account> => {
            const { data } = await api.put<Account>(`/accounts/${accountId}`, { alias });
            return data;
        },

        // DELETE con manejo específico de HttpError
        deleteMovement: async (id: string): Promise<void> => {
            try {
                await api.delete<void>(`/movements/${id}`);
            } catch (err) {
                if (isHttpError(err) && err.status === 404) {
                    return;
                }
                throw err;
            }
        },
    };
}
```

> Al operar solo con `useApiClient()`, la caché interna permanece vacía y puedes integrarlo libremente con `useState`, Zustand, Redux Toolkit o TanStack Query.

### 3. Estado de carga global (`useHttpLoading`)

Expone un booleano reactivo (`true` mientras haya al menos una petición HTTP rastreada en vuelo) y solo re-renderiza cuando cambia de `false ↔ true`:

```tsx
import { useHttpLoading } from '@bank/http-react';

export function GlobalLoadingBar() {
    const isLoading = useHttpLoading();

    if (!isLoading) return null;
    return (
        <div className="top-progress-bar" aria-busy="true">
            Cargando...
        </div>
    );
}
```

Para peticiones silenciosas que no deben activar la barra global (por ejemplo, telemetría), pasa `{ trackLoading: false }` en las opciones de `api.get/post(...)`.

---

## Configuración avanzada

Cuando necesites interceptores, reintentos, transformación de mensajes de negocio u observadores globales de error (logging, telemetría, redirección `401`), puedes pasar una configuración completa o una instancia preconstruida de `PlatformClient`:

```tsx
import { HttpPlatformProvider, createPlatformClient } from '@bank/http-react';

const platformClient = createPlatformClient({
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'web' },
    credentials: 'include',
    retry: { maxAttempts: 2 },
    interceptors: [
        (req, next) => {
            const token = authStore.getToken();
            return token ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } }) : next(req);
        },
    ],
    errorMapper: (error) =>
        error.status === 503
            ? error.with({ message: 'Servicio temporalmente no disponible. Intenta nuevamente.' })
            : error,
    onError: (error) => {
        if (error.status === 401) {
            window.location.assign('/login');
        }
    },
});

export function App() {
    return (
        <HttpPlatformProvider client={platformClient}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

- **Propiedad del ciclo de vida:** cuando pasas `config={...}`, `<HttpPlatformProvider>` crea un `PlatformClient` aislado y ejecuta `client.clear()` automáticamente al desmontarse. Cuando pasas `client={platformClient}`, el ciclo de vida pertenece al llamador (no se limpia al desmontar el provider).
- **Orden del pipeline:** los interceptores envuelven al ciclo de reintentos (`interceptores → retry → transport`), y los reintentos solo se aplican por defecto a errores transitorios en métodos idempotentes (`GET`, `PUT`, `DELETE`).

---

## Manejo de errores (`HttpError`)

Todos los fallos se normalizan a `HttpError` (`code`, `message`, `status`, `details`, `correlationId`, `retryable`) y se verifican de forma segura entre módulos con `isHttpError(err)`:

| `HttpError.code`    | Cuándo aparece                                                                             | `retryable` por defecto |
| ------------------- | ------------------------------------------------------------------------------------------ | :---------------------: |
| `NETWORK_ERROR`     | Sin conexión, DNS o fallo de red en `fetch`                                                |           Sí            |
| `TIMEOUT_ERROR`     | Se superó `timeoutMs` en un intento                                                        |           Sí            |
| `ABORTED_ERROR`     | Cancelación intencional (`AbortSignal`, cambio de ruta o desmontaje; no dispara `onError`) |           No            |
| `HTTP_CLIENT_ERROR` | Respuesta `4xx` (`429` sí es `retryable`; `400`/`401`/`403`/`404`/`422` no)                |       Solo `429`        |
| `HTTP_SERVER_ERROR` | Respuesta `5xx` (`502`/`503`/`504` sí son `retryable`; `500` no)                           |   `502`, `503`, `504`   |
| `PARSE_ERROR`       | Respuesta `application/json` inválida o fallo en el mapper/validador `parse`               |           No            |
| `UNKNOWN_ERROR`     | Error de serialización del body o fallo no clasificado de un transporte/interceptor custom |           No            |

---

## Funcionalidades adicionales: capa reactiva con Hooks (opcional)

Además del cliente HTTP base, `@bank/http-react` ofrece hooks opcionales de **server state mínimo** sobre `useSyncExternalStore` (deduplicación de lecturas en vuelo, caché compartida por clave, cancelación automática e invalidación; sin `staleTime`, GC por timers ni _optimistic updates_).

### Lectura reactiva (`useResource`)

Acepta una URL directa o un descriptor `ResourceRequest` (`{ url, params, headers, credentials, ... }`) — los objetos inline con valores equivalentes comparten la misma clave determinista sin provocar re-fetches innecesarios:

```tsx
import { useResource } from '@bank/http-react';
import { useState } from 'react';

export function AccountDetail({ accountId }: { accountId: string }) {
    const [typeFilter, setTypeFilter] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

    // Forma corta por URL (pasa null/undefined/'' para pausar)
    const account = useResource<Account>(`/accounts/${accountId}`);

    // Descriptor declarativo con params y mapeo/validación opcional (`parse`)
    const movements = useResource(
        {
            url: '/movements',
            params: { type: typeFilter },
            credentials: 'include',
        },
        { parse: (raw) => (raw as MovementDto[]).map(mapMovementDto) },
    );

    if (account.isLoading) return <p>Cargando cuenta...</p>;
    if (account.error) {
        return (
            <div>
                <p>
                    {account.error.message} (Ref: {account.error.correlationId})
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

> Para orquestar múltiples peticiones en un solo recurso existe también la sobrecarga avanzada con fetcher `(http, key, signal) => ...`, donde `http` ya incluye cancelación automática y desenvuelve `HttpPlatformResponse<T>` sin `async/await`.

### Mutaciones reactivas (`useMutation`)

Acepta un objeto de configuración con `request` declarativo (`POST` por defecto) o `mutationFn` (para delegar a tu hook/servicio o usar `http`):

```tsx
import { useMutation } from '@bank/http-react';

export function MovementForm({ onCreated }: { onCreated: (id: string) => void }) {
    const createMovement = useMutation({
        request: (payload: CreateMovementDto) => ({
            url: '/movements',
            method: 'POST',
            body: payload,
        }),
        parse: (raw) => mapMovementDto(raw as MovementDto),
        // Opcional: refresca recursos activos bajo '/movements' al completarse con éxito
        invalidates: ['/movements'],
        onSuccess: (created) => onCreated(created.id),
    });

    return (
        <div>
            <button
                type="button"
                disabled={createMovement.isPending}
                onClick={() =>
                    createMovement.mutate({
                        accountId: 'acc-1',
                        type: 'DEBIT',
                        amount: 120,
                        description: 'Pago',
                    })
                }
            >
                {createMovement.isPending ? 'Registrando...' : 'Registrar movimiento'}
            </button>
            {createMovement.error && (
                <p role="alert">
                    {createMovement.error.message} (Ref: {createMovement.error.correlationId})
                </p>
            )}
        </div>
    );
}
```

> **Ciclo de vida ante desmontaje:** si el componente se desmonta con una mutación en vuelo, el adaptador **no aborta** la escritura bancaria ni omite `invalidates` (la caché compartida se refresca si el servidor aceptó la operación), pero sí **suprime los callbacks ligados al componente** (`onSuccess`, `onError`, `onCallbackError`) para evitar toasts o navegaciones fantasma.

### Control directo de caché y sesión (`usePlatformClient`)

Útil para invalidación manual (`client.invalidate('/accounts')`) o limpieza completa de caché y peticiones activas al cerrar sesión (`client.clear()`):

```tsx
const platform = usePlatformClient();

function handleLogout() {
    platform.clear();
}
```

---

## Testing con `@testing-library/react`

Inyecta un `HttpTransport` determinista en `<HttpPlatformProvider config={{ transport }}>` para probar hooks o componentes sin red real:

```tsx
import { HttpPlatformProvider, useApiClient, useResource, type HttpTransport } from '@bank/http-react';
import { renderHook, waitFor } from '@testing-library/react';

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

// Uso base con useApiClient()
const { result: apiResult } = renderHook(() => useApiClient(), { wrapper });
const { data } = await apiResult.current.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);

// Capa reactiva con useResource()
const { result } = renderHook(() => useResource<Account[]>('/accounts'), { wrapper });
await waitFor(() => expect(result.current.isSuccess).toBe(true));
expect(result.current.data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```

---

## Compatibilidad y versionamiento

| Paquete / Runtime       | Versión soportada                                  |
| ----------------------- | -------------------------------------------------- |
| `react`                 | `>= 18.0.0` (probado en React 19 con `StrictMode`) |
| `@bank/http-core`       | Misma versión que este paquete (versionado fijo)   |
| Node.js (SSR / tooling) | `>= 20.0.0`                                        |

- Estrategia de versionamiento SemVer y deprecaciones: [ADR-003](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/003-versioning-and-evolution.md).
- Arquitectura de núcleo agnóstico y adaptadores delgados: [ADR-001](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/001-headless-core-and-adapters.md).
