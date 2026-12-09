# @bank-http/react

> **HTTP bancario idiomático para React 18 y 19 en 2 pasos.** React Context, `useSyncExternalStore`, cero singletons globales y 100% listo para `StrictMode` y Concurrent Rendering.

Deja de cablear `fetch`, `AbortController`, reintentos, interceptores y barras de carga a mano en cada app React. `@bank-http/react` conecta tu árbol de componentes con **`@bank-http/core`** mediante `<HttpPlatformProvider>`, `useApiClient()` y `useHttpLoading()` — manteniendo tus microfrontends y requests SSR completamente aislados.

---

## Por qué les gusta a los equipos React

- **Adopción en 30 segundos**: envuelve tu app en `<HttpPlatformProvider>` y llama a `useApiClient()`.
- **Listo para React 19 y `StrictMode`**: basado en `useSyncExternalStore` y compatible con React Compiler (sin fugas ni dobles montajes rotos).
- **Aislado por árbol (sin singletons globales)**: dos microfrontends en la misma página o dos requests SSR nunca mezclan caché ni configuración.
- **Seguro para banca por defecto**: _full jitter_, `Retry-After` (`429`/`503`), `408` reintentable, `deadlineMs` total y `POST` nunca reintenta salvo opt-in (con `Idempotency-Key` automático).
- **Un solo contrato de error (`HttpError`)** + validación/mapeo inline con `parse` en `api.get()`/`api.post()`.
- **Capa reactiva opcional**: usa solo `useApiClient()` con tus repositorios hexagonales, Zustand, Redux o TanStack Query — o usa `useResource()` / `useMutation()` incluidos sin instalar nada extra.

---

## Instalación

**pnpm**

```bash
pnpm add @bank-http/react
```

**npm**

```bash
npm install @bank-http/react
```

**yarn**

```bash
yarn add @bank-http/react
```

> Disponible en npmjs sin configuración adicional. Si consumes desde un registro corporativo privado, configura el scope `@bank-http` en tu `.npmrc`:
>
> ```ini
> @bank-http:registry=https://registry.example.internal/npm/
> ```
>
> `@bank-http/core` se instala automáticamente como dependencia y `react >= 18.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` desde `@bank-http/react` para evitar copias duplicadas.

---

## Quick Start en 30 segundos

### 1. Envuelve tu app con `<HttpPlatformProvider>`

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

### 2. Haz peticiones con `useApiClient()`

`useApiClient()` te da el cliente HTTP puro (`get`, `post`, `put`, `delete`, `request`) **sin caché ni estado implícito** — ideal para repositorios hexagonales, hooks de dominio o stores externos:

```tsx
import { isHttpError, useApiClient } from '@bank-http/react';

export function useBankingApi() {
    const api = useApiClient();

    return {
        // GET con query params (valores undefined/null se omiten automáticamente)
        getMovements: async (type?: 'DEBIT' | 'CREDIT'): Promise<Movement[]> => {
            const { data } = await api.get<Movement[]>('/movements', { params: { type } });
            return data;
        },

        // GET con validación/mapeo inline (`parse` infiere el tipo de retorno)
        getAccounts: async (): Promise<Account[]> => {
            const { data } = await api.get('/accounts', {
                parse: (raw) => (raw as AccountDto[]).map(mapAccountDto),
            });
            return data;
        },

        // POST tipado con acceso a metadatos (`correlationId`, `status`, `durationMs`)
        createMovement: async (payload: CreateMovementDto) => {
            const res = await api.post<Movement, CreateMovementDto>('/movements', payload);
            return { movement: res.data, correlationId: res.correlationId };
        },

        // PUT
        updateAccountAlias: async (accountId: string, alias: string): Promise<Account> => {
            const { data } = await api.put<Account>(`/accounts/${accountId}`, { alias });
            return data;
        },

        // DELETE con manejo tipado de HttpError
        deleteMovement: async (id: string): Promise<void> => {
            try {
                await api.delete<null>(`/movements/${id}`);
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

> Usando solo `useApiClient()`, la caché interna permanece vacía y puedes combinarlo libremente con `useState`, Zustand, Redux Toolkit o TanStack Query.

### 3. Barra de carga global en 3 líneas (`useHttpLoading`)

Solo re-renderiza cuando el estado global cambia entre `false ↔ true`:

```tsx
import { useHttpLoading } from '@bank-http/react';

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

> Para peticiones silenciosas (telemetría, polling), pasa `{ trackLoading: false }` en `api.get/post(...)`.

---

## Configuración para producción

Pasa una instancia creada con `createPlatformClient(...)` cuando quieras configurar interceptores, reintentos, mapeo de mensajes de negocio u observadores globales (o compartir el mismo cliente fuera de React, por ejemplo con Zustand):

```tsx
import { HttpPlatformProvider, createPlatformClient } from '@bank-http/react';

const platformClient = createPlatformClient({
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000, // por intento
    deadlineMs: 20_000, // total incluyendo reintentos y backoff
    headers: { 'X-Channel': 'web' },
    credentials: 'include',
    retry: { maxAttempts: 2, baseDelayMs: 300 },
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

- **Ciclo de vida predecible:** con `config={...}`, el provider crea un cliente propio y ejecuta `clear()` al desmontarse; con `client={platformClient}`, el ciclo de vida lo controla tu aplicación.
- **Orden del pipeline:** `interceptores → retry → transport`, con reintento automático solo en errores transitorios y métodos idempotentes (`GET`, `PUT`, `DELETE`) por defecto.

---

## Manejo de errores (`HttpError`)

Todos los fallos llegan normalizados como `HttpError` (`code`, `message`, `status`, `details`, `correlationId`, `retryable`) y se validan con `isHttpError(err)`:

| `HttpError.code`    | Cuándo aparece                                                                             | Reintentable por defecto         |
| ------------------- | ------------------------------------------------------------------------------------------ | -------------------------------- |
| `NETWORK_ERROR`     | Sin conexión, DNS o fallo de red en `fetch`                                                | Sí                               |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                                        | Sí (intento) / No (`deadlineMs`) |
| `ABORTED_ERROR`     | Cancelación intencional (`AbortSignal`, cambio de ruta o desmontaje; no dispara `onError`) | No                               |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx` (`408` y `429` reintentables; `400`/`401`/`403`/`404`/`422` no)           | Solo `408` y `429`               |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (`502`/`503`/`504` reintentables, incluso si el gateway devolvió HTML)    | `502`, `503`, `504`              |
| `PARSE_ERROR`       | JSON corrupto en `2xx` o excepción en el validador/mapper `parse`                          | No                               |
| `UNKNOWN_ERROR`     | Body no serializable o fallo no clasificado de un transporte/interceptor custom            | No                               |

---

## Capa reactiva con Hooks (opcional)

Si quieres lecturas reactivas con deduplicación, caché compartida, cancelación automática e invalidación **sin instalar otra librería de estado**, usa `useResource`, `useMutation` y `usePlatformClient`:

### Lectura reactiva (`useResource`)

Los objetos inline con valores equivalentes generan la misma clave determinista sin causar re-fetches innecesarios:

```tsx
import { useResource } from '@bank-http/react';
import { useState } from 'react';

export function AccountDetail({ accountId }: { accountId: string }) {
    const [typeFilter, setTypeFilter] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

    // Forma corta por URL (pasa null/undefined/'' para pausar)
    const account = useResource<Account>(`/accounts/${accountId}`);

    // Descriptor declarativo con params + parse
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

### Mutaciones reactivas (`useMutation`)

```tsx
import { useMutation } from '@bank-http/react';

export function MovementForm({ onCreated }: { onCreated: (id: string) => void }) {
    const createMovement = useMutation({
        request: (payload: CreateMovementDto) => ({
            url: '/movements',
            method: 'POST',
            body: payload,
        }),
        parse: (raw) => mapMovementDto(raw as MovementDto),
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

> **Seguro al desmontar:** si el componente se desmonta mientras un `POST` está en vuelo, la escritura no se aborta y `invalidates` sigue refrescando la caché compartida, pero los callbacks de UI (`onSuccess`/`onError`) se suprimen para evitar toasts o navegaciones fantasma.

### Limpieza de sesión (`usePlatformClient`)

```tsx
const platform = usePlatformClient();

function handleLogout() {
    platform.clear(); // cancela peticiones activas y purga toda la caché
}
```

---

## Testing en 5 líneas con `@testing-library/react`

Inyecta un `HttpTransport` en memoria — sin servidor ni mocks globales de `fetch`:

```tsx
import { HttpPlatformProvider, useApiClient, useResource, type HttpTransport } from '@bank-http/react';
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

// Capa base con useApiClient()
const { result: apiResult } = renderHook(() => useApiClient(), { wrapper });
const { data } = await apiResult.current.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);

// Capa reactiva con useResource()
const { result } = renderHook(() => useResource<Account[]>('/accounts'), { wrapper });
await waitFor(() => expect(result.current.isSuccess).toBe(true));
expect(result.current.data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```

---

## Compatibilidad y referencias

| Paquete / Runtime       | Versión soportada                                  |
| ----------------------- | -------------------------------------------------- |
| `react`                 | `>= 18.0.0` (probado en React 19 con `StrictMode`) |
| `@bank-http/core`       | Misma versión que este paquete (versionado fijo)   |
| Node.js (SSR / tooling) | `>= 20.0.0`                                        |

- Estrategia de versionamiento SemVer y deprecaciones: [ADR-003](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/003-versioning-and-evolution.md).
- Arquitectura de núcleo agnóstico y adaptadores delgados: [ADR-001](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/001-headless-core-and-adapters.md).
