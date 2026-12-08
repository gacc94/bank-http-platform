# @bank/http-angular

Adaptador delgado basado en **Angular Signals e Inyección de Dependencias funcional** sobre `@bank/http-core` para estandarizar consumo REST, interceptores, manejo centralizado de errores y estados de carga en aplicaciones Angular (**v20+**, _standalone_ y _zoneless_).

## Instalación

```bash
pnpm add @bank/http-angular
```

> `@bank/http-core` se instala automáticamente como dependencia y `@angular/core >= 20.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` directamente desde `@bank/http-angular` para evitar duplicar copias del core en la aplicación.

## Configuración (`app.config.ts`)

```ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
    HttpError,
    provideHttpPlatform,
    withErrorHandler,
    withErrorMapper,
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
                credentials: 'include',
            },
            withRetry({ maxAttempts: 2 }),
            withInterceptors([
                (req, next) =>
                    next({
                        ...req,
                        headers: { ...req.headers, Authorization: 'Bearer demo-token' },
                    }),
            ]),
            // withErrorMapper transforma el HttpError antes de entregarlo al consumidor.
            withErrorMapper((error) =>
                error.status === 503
                    ? new HttpError({
                          ...error,
                          message: 'Servicio temporalmente no disponible.',
                      })
                    : error,
            ),
            // withErrorHandler solo observa el error (logging, toasts o redirect 401) sin alterarlo.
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

### Lectura reactiva (`injectResource`) y carga global (`injectHttpLoading`)

```ts
import { Component, input } from '@angular/core';
import { injectHttpLoading, injectResource } from '@bank/http-angular';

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

    readonly account = injectResource(
        () => `/accounts/${this.id()}`,
        async (http, signal) => (await http.get<Account>(`/accounts/${this.id()}`, { signal })).data,
    );
}
```

### Mutaciones con invalidación automática (`injectMutation`)

```ts
readonly createMovement = injectMutation<CreateMovementDto, Movement>(
    async (http, payload) => (await http.post<Movement>('/movements', payload)).data,
    { invalidates: ['/movements'] },
);

onSubmit(payload: CreateMovementDto) {
    this.createMovement.mutate(payload);
}
```

### Coexistencia y adopción progresiva (`injectApiClient`)

`@bank/http-angular` incluye un **server state mínimo propio** (`injectResource`, `injectMutation` e `invalidates`; sin `staleTime`, GC por timers ni _optimistic updates_). Si un equipo ya utiliza RxJS o su propio gestor de caché (como TanStack Angular Query), puede usar únicamente la capa HTTP estandarizada mediante `injectApiClient()`:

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
