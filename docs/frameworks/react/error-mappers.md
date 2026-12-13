# Error Mappers en `@bank-http/react`

Configura `errorMapper` con una función **`HttpErrorMapper`** o un arreglo ordenado ejecutado de izquierda a derecha, con aislamiento automático si alguno lanza excepción.

## 1. Mapper de dominio con diccionarios (`Record`)

```ts
// infrastructure/http/mappers/banking-error.mapper.ts
import type { HttpErrorMapper } from '@bank-http/react';

export type BankingErrorReason = 'CORE_MAINTENANCE' | 'INSUFFICIENT_FUNDS' | 'DAILY_LIMIT_EXCEEDED' | 'ACCOUNT_BLOCKED';

const MESSAGE_BY_REASON: Readonly<Record<BankingErrorReason, string>> = {
    CORE_MAINTENANCE: 'Estamos en mantenimiento programado. Intenta en unos minutos.',
    INSUFFICIENT_FUNDS: 'No cuentas con saldo suficiente para esta operación.',
    DAILY_LIMIT_EXCEEDED: 'Superaste tu límite diario de operaciones.',
    ACCOUNT_BLOCKED: 'Tu cuenta se encuentra bloqueada. Comunícate con soporte.',
};

const FALLBACK_BY_STATUS: Readonly<Record<number, string>> = {
    401: 'Tu sesión bancaria expiró. Vuelve a iniciar sesión para continuar.',
    503: 'El servicio de movimientos no está disponible temporalmente. Intenta nuevamente.',
};

export const bankingErrorMapper: HttpErrorMapper = (error) => {
    const byReason = error.reason ? MESSAGE_BY_REASON[error.reason as BankingErrorReason] : undefined;
    if (byReason) {
        return error.with({ message: byReason });
    }

    const byStatus = error.status !== undefined ? FALLBACK_BY_STATUS[error.status] : undefined;
    if (byStatus) {
        return error.with({ message: byStatus });
    }

    return error;
};
```

## 2. Encadenar `problemDetailsMapper` + mappers por módulo

Funciona igual en `createPlatformClient({...})` y en `<HttpPlatformProvider config={...}>`:

```tsx
import { HttpPlatformProvider, problemDetailsMapper } from '@bank-http/react';

import { bankingErrorMapper } from './infrastructure/http/mappers/banking-error.mapper';
import { movementsErrorMapper } from './infrastructure/http/mappers/movements-error.mapper';

export function App() {
    return (
        <HttpPlatformProvider
            config={{
                baseUrl: '/api',
                errorMapper: [problemDetailsMapper, movementsErrorMapper, bankingErrorMapper],
            }}
        >
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

- Usa siempre `error.with({ message, reason })` para preservar `code`, `status`, `outcome`, `details` no enumerable, `correlationId` y `serverRequestId`.
- Consulta la tabla completa de `HttpError` y protecciones de `outcome` en [Error Mappers en Core](../core/error-mappers.md).

## Siguiente paso

Configura observadores globales y manejo en componentes con [Error Handlers](./error-handlers.md).
