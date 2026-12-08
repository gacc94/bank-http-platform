# @bank/http-angular

Adaptador delgado basado en **Angular Signals e Inyección de Dependencias funcional** sobre `@bank/http-core` para estandarizar consumo REST, interceptores, manejo centralizado de errores y estados de carga en aplicaciones Angular (v18+, _standalone_ y _zoneless_).

## Instalación

```bash
pnpm add @bank/http-angular
```

> `@bank/http-core` se instala automáticamente como dependencia y `@angular/core >= 18.0.0` es `peerDependency`.

## Configuración (`app.config.ts`)

```ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
    provideHttpPlatform,
    withCredentials,
    withErrorHandler,
    withInterceptors,
    withRetry,
} from '@bank/http-angular';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform(
            {
                baseUrl: 'http://localhost:3001/api',
                timeoutMs: 8_000,
                headers: { 'X-Channel': 'web' },
            },
            withCredentials('include'),
            withRetry({ maxAttempts: 2 }),
            withInterceptors([
                (req, next) =>
                    next({
                        ...req,
                        headers: { ...req.headers, Authorization: 'Bearer demo-token' },
                    }),
            ]),
            withErrorHandler((error) => {
                if (error.status === 401) {
                    inject(Router).navigateByUrl('/login');
                }
            }),
        ),
    ],
};
```

## Uso en componentes con Signals

### Lectura reactiva (`injectHttpGet`) y estado de carga (`injectHttpLoading`)

```ts
import { Component, input } from '@angular/core';
import { injectHttpGet, injectHttpLoading } from '@bank/http-angular';

@Component({
    selector: 'bank-account-detail',
    template: `
        @if (isGlobalLoading()) {
            <div class="progress-bar">Cargando...</div>
        }
        @if (account.isLoading()) {
            <p>Obteniendo cuenta...</p>
        } @else if (account.error(); as err) {
            <p>{{ err.message }} (Ref: {{ err.correlationId }})</p>
            <button (click)="account.reload()">Reintentar</button>
        } @else if (account.data(); as data) {
            <h2>{{ data.alias }}</h2>
        }
    `,
})
export class AccountDetailComponent {
    readonly id = input.required<string>();
    readonly isGlobalLoading = injectHttpLoading();
    readonly account = injectHttpGet<Account>(() => `/accounts/${this.id()}`);
}
```

### Mutaciones con invalidación automática (`injectHttpPost`)

```ts
readonly createMovement = injectHttpPost<Movement, CreateMovementDto>('/movements', {
    invalidates: ['/movements'],
});

onSubmit(payload: CreateMovementDto) {
    this.createMovement.mutate(payload);
}
```

### Adopción progresiva (`injectApiClient`)

Si un equipo ya utiliza RxJS o su propio gestor de caché, puede inyectar únicamente el cliente HTTP estandarizado:

```ts
const api = injectApiClient();
const response = await api.get<Account[]>('/accounts');
```

## Scripts

```bash
pnpm --filter @bank/http-angular build
pnpm --filter @bank/http-angular lint
pnpm --filter @bank/http-angular typecheck
pnpm --filter @bank/http-angular test
pnpm --filter @bank/http-angular test:coverage
pnpm --filter @bank/http-angular test:build
```
