# Signals reactivos y Testing en `@bank-http/angular`

Primitivas opcionales basadas en Angular Signals (`injectHttpLoading`, `injectResource`, `injectMutation`, `injectPlatformClient`) y pruebas unitarias con `TestBed`.

## 1. Indicador global de carga (`injectHttpLoading`)

```ts
import { Component } from '@angular/core';
import { injectHttpLoading } from '@bank-http/angular';

@Component({
    selector: 'bank-shell',
    template: `
        @if (isLoading()) {
            <div class="progress-bar" aria-busy="true">Cargando...</div>
        }
        <router-outlet />
    `,
})
export class AppShellComponent {
    readonly isLoading = injectHttpLoading();
}
```

Pasa `{ trackLoading: false }` en cualquier petición silenciosa que no deba activar la barra global.

## 2. Lectura reactiva con caché (`injectResource`)

`injectResource` se re-ejecuta automáticamente cuando cambia un Signal, cancela peticiones previas al cambiar parámetros y se integra con `PendingTasks` en SSR:

```ts
import { Component, input, signal } from '@angular/core';
import { encodePath, injectResource, type HttpErrorCode } from '@bank-http/angular';

import { accountSchema, movementsSchema } from '../../infrastructure/http/mappers/account.mapper';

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
        parse: accountSchema,
    });

    readonly movements = injectResource(() => ({ url: '/movements', params: { type: this.typeFilter() } }), {
        parse: movementsSchema,
    });

    errorText(code: HttpErrorCode): string {
        return ERROR_MESSAGES[code] ?? 'No pudimos cargar la información.';
    }
}
```

## 3. Mutaciones e invalidación (`injectMutation` + `injectPlatformClient`)

```ts
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { injectMutation, injectPlatformClient } from '@bank-http/angular';

// Mutación declarativa con invalidación automática de caché y soporte DI:
readonly createMovement = injectMutation(() => {
    const router = inject(Router);
    return {
        request: (payload: CreateMovementDto) => ({ url: '/movements', method: 'POST', body: payload }),
        parse: movementSchema,
        invalidates: ['/accounts', '/movements'],
        onSuccess: (created) => void router.navigate(['/movements', created.id]),
    };
});

// En logout: cancela peticiones activas y purga toda la caché
const platform = injectPlatformClient();
platform.clear();
```

## 4. Testing con `TestBed` y `HttpTransport`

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

## Volver al índice

Regresa al [Índice de `@bank-http/angular`](./README.md).
