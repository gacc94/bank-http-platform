# @bank-http/angular

Adaptador de [`@bank-http/core`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-core#readme) para Angular 20+ con configuración funcional (`provideHttpPlatform`), inyección de dependencias (`injectApiClient`), Signals de carga (`injectHttpLoading`) y primitivas reactivas opcionales (`injectResource`, `injectMutation`).

## Instalación

**Angular CLI (recomendado)**

```bash
ng add @bank-http/angular
```

**npm**

```bash
npm install @bank-http/angular
```

**pnpm**

```bash
pnpm add @bank-http/angular
```

**yarn**

```bash
yarn add @bank-http/angular
```

> Requiere `@angular/core >= 20.0.0 < 23.0.0`. `@bank-http/core` se instala como dependencia y sus símbolos públicos se re-exportan desde `@bank-http/angular`.

## Quick Start

### 1. Configurar el provider en `app.config.ts`

```ts
import { ApplicationConfig } from '@angular/core';
import { provideHttpPlatform } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform({
            baseUrl: 'http://localhost:3001/api',
        }),
    ],
};
```

### 2. Consumir endpoints con `injectApiClient()`

```ts
import { Injectable } from '@angular/core';
import { encodePath, injectApiClient, isHttpError } from '@bank-http/angular';

@Injectable({ providedIn: 'root' })
export class AccountsApiService {
    private readonly api = injectApiClient();

    async getAccounts(status?: string): Promise<Account[]> {
        const { data } = await this.api.get('/accounts', {
            params: { status },
            parse: parseAccounts,
        });
        return data;
    }

    async createMovement(payload: CreateMovementDto): Promise<Movement> {
        const { data } = await this.api.post<Movement, CreateMovementDto>('/movements', payload, {
            parse: parseMovement,
        });
        return data;
    }

    async updateAlias(id: string, alias: string): Promise<Account> {
        const { data } = await this.api.put<Account>(encodePath`/accounts/${id}`, { alias });
        return data;
    }

    async deleteMovement(id: string): Promise<void> {
        try {
            await this.api.delete<void>(encodePath`/movements/${id}`);
        } catch (err) {
            if (isHttpError(err) && err.status === 404) return;
            throw err;
        }
    }
}
```

### 3. Estado de carga global (`injectHttpLoading`)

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

Para excluir una petición del indicador global, pasa `{ trackLoading: false }`.

## Configuración avanzada (`withHttp*`)

Los features usan prefijo `withHttp*` para convivir sin colisiones con `@angular/common/http`:

```ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
    problemDetailsMapper,
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
} from '@bank-http/angular';

import { AuthService } from './auth.service';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform(
            {
                baseUrl: 'http://localhost:3001/api',
                timeoutMs: 8_000,
                deadlineMs: 20_000,
                headers: { 'X-Channel': 'web' },
            },
            withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([
                (req, next) => {
                    const token = inject(AuthService).token();
                    return token
                        ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } })
                        : next(req);
                },
            ]),
            withHttpErrorMapper([
                problemDetailsMapper,
                (error) =>
                    error.status === 503 ? error.with({ message: 'Servicio temporalmente no disponible.' }) : error,
            ]),
            withHttpErrorHandler([
                (error) => {
                    const router = inject(Router);
                    if (error.status === 401 && router.url !== '/login') {
                        void router.navigateByUrl('/login');
                    }
                },
            ]),
        ),
    ],
};
```

- Orden de ejecución fijo: `interceptores → retry → transport`.
- Los callbacks corren en contexto de inyección: invoca `inject(...)` de forma síncrona antes del primer `await`.

## Errores (`HttpError`)

| `HttpError.code`    | Causa                                                                            | `HttpError.outcome`                        | Reintentable                                                             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `REQUEST_ERROR`     | Error de construcción cliente (URL/origen, traversal, headers, JSON, Web Crypto) | `'not_sent'`                               | No                                                                       |
| `NETWORK_ERROR`     | Error de red o transporte (o corte al leer body de `2xx`)                        | `'unknown'` / `'succeeded'`                | Sí en métodos idempotentes o con `Idempotency-Key` (No si `2xx`)         |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                              | `'unknown'` / `'succeeded'`                | Sí (intento idempotente / `Idempotency-Key`) / No (`deadlineMs` o `2xx`) |
| `ABORTED_ERROR`     | Cancelación vía `AbortSignal` (handler solo en `POST`/`PATCH` en vuelo)          | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx`                                                                 | `'rejected'` (`408`: `'unknown'`)          | Solo `408` y `429` (idempotentes o con `Idempotency-Key`)                |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (mensajes internos enmascarados)                                | `'unknown'` (`501`/`503`: `'rejected'`)    | `502`, `503` y `504` (idempotentes o con `Idempotency-Key`)              |
| `PARSE_ERROR`       | JSON inválido en `2xx` o excepción en `parse`                                    | `'succeeded'`                              | No                                                                       |
| `UNKNOWN_ERROR`     | Error no clasificado (mensaje genérico; original en `cause`)                     | `'not_sent'` / `'unknown'` / `'succeeded'` | No                                                                       |

## Capa reactiva con Signals (opcional)

### Lectura reactiva (`injectResource`)

> `parse` acepta funciones síncronas `(raw: unknown) => T` o cualquier esquema **Standard Schema v1** directamente (**Zod** `3.24+`/`v4`, **Valibot** `v1+`, **ArkType** `v2+`, o **Effect** mediante `Schema.standardSchemaV1(schema)`), con inferencia automática de `data()`.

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

    readonly account = injectResource<Account>(() => encodePath`/accounts/${this.id()}`);

    readonly movements = injectResource(() => ({ url: '/movements', params: { type: this.typeFilter() } }), {
        parse: parseMovements,
    });

    errorText(code: HttpErrorCode): string {
        return ERROR_MESSAGES[code] ?? 'No pudimos cargar la información.';
    }
}
```

### Mutaciones (`injectMutation`) y limpieza de caché (`injectPlatformClient`)

```ts
readonly createMovement = injectMutation(() => {
    const router = inject(Router);
    return {
        request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
        parse: parseMovement,
        invalidates: ['/movements'],
        onSuccess: (created) => void router.navigate(['/movements', created.id]),
    };
});

// En logout:
const platform = injectPlatformClient();
platform.clear();
```

## Testing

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

## Compatibilidad

| Paquete / Runtime | Versión soportada    |
| ----------------- | -------------------- |
| `@angular/core`   | `>= 20.0.0 < 23.0.0` |
| `@bank-http/core` | Misma versión        |
| Node.js           | `>= 20.0.0`          |
