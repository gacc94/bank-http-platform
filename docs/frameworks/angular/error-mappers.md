# Error Mappers en `@bank-http/angular`

Registra transformadores puros con `withHttpErrorMapper(...)` (acepta una función o un arreglo). Cada mapper se tipa con **`HttpErrorMapper`** y corre dentro del contexto de inyección de Angular (útil para servicios de i18n).

## 1. Mapper de dominio con diccionarios (`Record`)

```ts
// infrastructure/http/mappers/banking-error.mapper.ts
import type { HttpErrorMapper } from '@bank-http/angular';

export type BankingErrorReason = 'CORE_MAINTENANCE' | 'INSUFFICIENT_FUNDS' | 'DAILY_LIMIT_EXCEEDED' | 'ACCOUNT_BLOCKED';

const MESSAGE_BY_REASON: Readonly<Record<BankingErrorReason, string>> = {
    CORE_MAINTENANCE: 'Estamos en mantenimiento programado. Intenta en unos minutos.',
    INSUFFICIENT_FUNDS: 'No cuentas con saldo suficiente para esta operación.',
    DAILY_LIMIT_EXCEEDED: 'Superaste tu límite diario de operaciones.',
    ACCOUNT_BLOCKED: 'Tu cuenta se encuentra bloqueada. Comunícate con soporte.',
};

const FALLBACK_BY_STATUS: Readonly<Record<number, string>> = {
    401: 'Tu sesión bancaria expiró. Vuelve a iniciar sesión para continuar.',
    503: 'El servicio no está disponible temporalmente. Intenta nuevamente.',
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

## 2. Mapper con Angular DI (ej. i18n)

```ts
import { inject } from '@angular/core';
import type { HttpErrorMapper } from '@bank-http/angular';

import { I18nService } from '../../i18n/i18n.service';

export const i18nErrorMapper: HttpErrorMapper = (error) => {
    if (!error.reason) {
        return error;
    }
    const i18n = inject(I18nService);
    const translated = i18n.tryTranslate(`errors.${error.reason}`);
    return translated ? error.with({ message: translated }) : error;
};
```

## 3. Encadenar `problemDetailsMapper` + mappers por dominio

```ts
provideHttpPlatform(
    { baseUrl: '/api' },
    withHttpErrorMapper([
        problemDetailsMapper, // 1. Extrae `reason` desde RFC 9457 (`details.code`)
        transfersErrorMapper, // 2. Mensajes propios de transferencias
        bankingErrorMapper, // 3. Fallback general por `reason` / `status`
    ]),
);
```

- Cada mapper corre en su propio límite aislado: si uno lanza excepción, se conserva el trabajo de los anteriores, siguen los siguientes y el fallo se reporta en `ctx.mapperError` hacia `withHttpErrorHandler`.
- Para la tabla completa de `code`, `outcome` y protecciones de seguridad, ver [Error Mappers en Core](../core/error-mappers.md).

## Siguiente paso

Configura telemetría y redirecciones globales en [Error Handlers](./error-handlers.md).
