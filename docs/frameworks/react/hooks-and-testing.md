# Hooks reactivos y Testing en `@bank-http/react`

Hooks opcionales basados en `useSyncExternalStore` (`useHttpLoading`, `useResource`, `useMutation`, `usePlatformClient`) y testing determinista con `@testing-library/react`.

## 1. Indicador global de carga (`useHttpLoading`)

```tsx
import { useHttpLoading } from '@bank-http/react';

export function GlobalLoadingBar() {
    const isLoading = useHttpLoading();
    if (!isLoading) return null;
    return (
        <div className="global-progress" aria-busy="true">
            Cargando...
        </div>
    );
}
```

Para excluir una petición silenciosa del indicador global, pasa `{ trackLoading: false }`.

## 2. Lectura reactiva con caché (`useResource`)

`useResource` deduplica peticiones concurrentes para la misma clave, cancela requests obsoletos al cambiar filtros y conserva la vista memoizada aunque el schema/parser se cree _inline_:

```tsx
import { encodePath, useResource, type HttpErrorCode } from '@bank-http/react';
import { useState } from 'react';

import { accountSchema, movementsSchema } from '../../infrastructure/http/mappers/movement.mapper';

const ERROR_MESSAGES: Partial<Record<HttpErrorCode, string>> = {
    NETWORK_ERROR: 'Sin conexión. Verifica tu red e intenta nuevamente.',
    TIMEOUT_ERROR: 'La solicitud tardó demasiado. Intenta nuevamente.',
};

export function AccountDetail({ accountId }: { accountId: string }) {
    const [typeFilter, setTypeFilter] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

    const account = useResource(encodePath`/accounts/${accountId}`, { parse: accountSchema });
    const movements = useResource({ url: '/movements', params: { type: typeFilter } }, { parse: movementsSchema });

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

## 3. Mutaciones e invalidación (`useMutation` + `usePlatformClient`)

```tsx
import { useMutation, usePlatformClient } from '@bank-http/react';

const createMovement = useMutation({
    request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
    parse: movementSchema,
    invalidates: ['/accounts', '/movements'],
    onSuccess: (created) => onCreated(created.id),
});

// En logout: cancela peticiones activas y purga toda la caché
const platform = usePlatformClient();
platform.clear();
```

## 4. Testing con `renderHook` y `HttpTransport`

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

## Volver al índice

Regresa al [Índice de `@bank-http/react`](./README.md).
