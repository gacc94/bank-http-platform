# Guía completa de `@bank-http/angular`

Referencia detallada del adaptador para Angular 20+ (standalone, Signals y _zoneless_): configuración funcional (`withHttp*`), contratos tipados, validación con **Standard Schema v1**, observadores con DI, primitivas reactivas y testing.

> ¿Solo necesitas registrar el provider y hacer peticiones básicas? Ve al [Quick Start de `@bank-http/angular`](../../packages/http-angular/README.md).

## Configuración avanzada (`withHttp*`)

Los _features_ usan prefijo `withHttp*` para convivir sin colisiones con `@angular/common/http`. Cada _feature_ acepta una función única o un arreglo, y todos los callbacks se ejecutan dentro del `EnvironmentInjector` de Angular (`inject(...)` síncrono antes del primer `await`):

```ts
// app.config.ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
    problemDetailsMapper,
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpPlatformInterceptor,
} from '@bank-http/angular';

import { AnalyticsService } from './infrastructure/analytics/analytics.service';
import { AuthService } from './infrastructure/auth/auth.service';

const authInterceptor: HttpPlatformInterceptor = (req, next) => {
    const token = inject(AuthService).token();
    return token ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } }) : next(req);
};

const bankingErrorMapper: HttpErrorMapper = (error) => {
    if (error.status === 503) {
        return error.with({ message: 'Servicio temporalmente no disponible.' });
    }
    return error;
};

const analyticsErrorHandler: HttpErrorHandler = (error, ctx) => {
    inject(AnalyticsService).trackError('http_error', {
        code: error.code,
        status: error.status ?? 0,
        outcome: error.outcome ?? 'unknown',
        reason: error.reason ?? 'UNSPECIFIED',
        endpoint: ctx?.url,
        correlationId: error.correlationId,
    });
};

const navigationErrorHandler: HttpErrorHandler = (error) => {
    const router = inject(Router);
    if (error.status === 401 && !router.url.startsWith('/login')) {
        void router.navigateByUrl('/login');
    }
};

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform(
            {
                baseUrl: '/api',
                timeoutMs: 8_000,
                deadlineMs: 20_000,
                headers: { 'X-Channel': 'web' },
            },
            withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([authInterceptor]),
            withHttpErrorMapper([problemDetailsMapper, bankingErrorMapper]),
            withHttpErrorHandler([analyticsErrorHandler, navigationErrorHandler]),
        ),
    ],
};
```

- **Orden fijo del pipeline**: `interceptores → retry → transport → parse → errorMapper (secuencial y aislado) → onError (paralelo y aislado)`.
- **Múltiples backends**: puedes registrar `provideHttpPlatform(...)` en el `providers` de una ruta _lazy_ para obtener un `PlatformClient` aislado por dominio (se limpia con `clear()` automáticamente al destruir el `EnvironmentInjector`), o usar `allowedOrigins` si comparten políticas de autenticación.

## Validación de respuestas (`parse` + Standard Schema v1)

`options.parse` en `api.get/post/...`, `injectResource` e `injectMutation` acepta funciones síncronas `(raw: unknown) => T` o cualquier esquema **Standard Schema v1**:

- **Directo**: **Zod** (`3.24+` / `v4`, recomendado `zod/mini` para mantener el bundle ligero), **Valibot** (`v1+`) y **ArkType** (`v2+`).
- **Con adaptador de la librería**: **Effect Schema** mediante `Schema.standardSchemaV1(schema)`.

```ts
import { Injectable } from '@angular/core';
import { encodePath, injectApiClient } from '@bank-http/angular';
import * as z from 'zod/mini';

const AccountSchema = z.object({
    id: z.string(),
    alias: z.string(),
    balance: z.number(),
});

@Injectable({ providedIn: 'root' })
export class AccountsRepository {
    private readonly api = injectApiClient();

    async getById(id: string, signal?: AbortSignal) {
        const { data } = await this.api.get(encodePath`/accounts/${id}`, {
            signal,
            parse: AccountSchema, // infiere `data: { id: string; alias: string; balance: number }`
        });
        return data;
    }
}
```

## Estado de carga global (`injectHttpLoading`)

```ts
import { Component } from '@angular/core';
import { injectHttpLoading } from '@bank-http/angular';

@Component({
    selector: 'bank-shell',
    template: `
        @if (isLoading()) {
            <div aria-busy="true">Cargando...</div>
        }
        <router-outlet />
    `,
})
export class AppShellComponent {
    readonly isLoading = injectHttpLoading();
}
```

Para excluir una petición silenciosa del indicador global, pasa `{ trackLoading: false }`.

## Capa reactiva opcional con Signals (`injectResource` e `injectMutation`)

### Lectura reactiva (`injectResource`)

```ts
import { Component, input, signal } from '@angular/core';
import { encodePath, injectResource, type HttpErrorCode } from '@bank-http/angular';

const ERROR_MESSAGES: Partial<Record<HttpErrorCode, string>> = {
    NETWORK_ERROR: 'Sin conexión. Verifica tu red e intenta nuevamente.',
    TIMEOUT_ERROR: 'La solicitud tardó demasiado. Intenta nuevamente.',
};

@Component({
    selector: 'bank-account-detail',
    template: `
        @if (account.isLoading()) {
            <p>Cargando...</p>
        } @else if (account.error(); as err) {
            <p>{{ errorText(err.code) }} (Ref: {{ err.correlationId }})</p>
            <button type="button" (click)="account.reload()">Reintentar</button>
        } @else if (account.data(); as data) {
            <h2>{{ data.alias }}</h2>
        }
    `,
})
export class AccountDetailComponent {
    readonly id = input.required<string>();
    readonly typeFilter = signal<'DEBIT' | 'CREDIT'>('DEBIT');

    readonly account = injectResource(() => encodePath`/accounts/${this.id()}`, {
        parse: AccountSchema,
    });

    readonly movements = injectResource(() => ({ url: '/movements', params: { type: this.typeFilter() } }), {
        parse: MovementsSchema,
    });

    errorText(code: HttpErrorCode): string {
        return ERROR_MESSAGES[code] ?? 'No pudimos cargar la información.';
    }
}
```

### Mutaciones (`injectMutation`) y limpieza de sesión (`injectPlatformClient`)

```ts
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { injectMutation, injectPlatformClient } from '@bank-http/angular';

readonly createMovement = injectMutation(() => {
    const router = inject(Router);
    return {
        request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
        parse: MovementSchema,
        invalidates: ['/accounts', '/movements'],
        onSuccess: (created) => void router.navigate(['/movements', created.id]),
    };
});

// En logout:
const platform = injectPlatformClient();
platform.clear();
```

## Errores (`HttpError`) y `safe()`

Todos los detalles de la taxonomía (`code`, `outcome`, `reason`, `isAuthError`, `isValidationError`, `problemDetailsMapper`, `safe()`) están documentados en la [Guía completa de `@bank-http/core`](./core.md#manejo-de-errores-httperror) y se re-exportan directamente desde `@bank-http/angular`.

## Testing

Inyecta un `HttpTransport` en memoria con `TestBed`:

```ts
import { TestBed } from '@angular/core/testing';
import { injectApiClient, provideHttpPlatform, type HttpTransport } from '@bank-http/angular';

const mockTransport: HttpTransport = {
    send: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
    }),
};

TestBed.configureTestingModule({
    providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: mockTransport })],
});

const api = TestBed.runInInjectionContext(() => injectApiClient());
const { data } = await api.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```
