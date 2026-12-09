# @bank/http-angular

Adaptador delgado basado en **Inyección de Dependencias funcional y Angular Signals** para consumir la capa HTTP estandarizada de `@bank/http-core` en aplicaciones Angular **v20+** (_standalone_ y _zoneless_).

---

## Instalación

```bash
# npm
npm install @bank/http-angular

# pnpm
pnpm add @bank/http-angular

# yarn
yarn add @bank/http-angular
```

> Si consumes el paquete desde un registro privado corporativo, configura el scope `@bank` en tu `.npmrc`:
>
> ```ini
> @bank:registry=https://registry.example.internal/npm/
> ```
>
> `@bank/http-core` se instala automáticamente como dependencia y `@angular/core >= 20.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` desde `@bank/http-angular` para evitar copias duplicadas.

---

## Quick Start

### 1. Registrar el provider en `app.config.ts`

```ts
import { ApplicationConfig } from '@angular/core';
import { provideHttpPlatform } from '@bank/http-angular';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform({
            baseUrl: 'http://localhost:3001/api',
        }),
    ],
};
```

### 2. Consumir endpoints con `injectApiClient()`

`injectApiClient()` expone el cliente HTTP base (`get`, `post`, `put`, `delete`, `request`) **sin caché ni estado implícito**. Cada llamada devuelve `HttpPlatformResponse<T>` (`data`, `status`, `headers`, `durationMs`, `correlationId`) y normaliza cualquier fallo a `HttpError`:

```ts
import { Injectable } from '@angular/core';
import { injectApiClient, isHttpError } from '@bank/http-angular';

@Injectable({ providedIn: 'root' })
export class BankingApiService {
    private readonly api = injectApiClient();

    // GET (con query params opcionales; valores undefined se omiten)
    async getMovements(type?: 'DEBIT' | 'CREDIT'): Promise<Movement[]> {
        const { data } = await this.api.get<Movement[]>('/movements', {
            params: { type },
        });
        return data;
    }

    // POST (con acceso opcional a metadatos como correlationId o status)
    async createMovement(payload: CreateMovementDto): Promise<{ movement: Movement; correlationId: string }> {
        const res = await this.api.post<Movement, CreateMovementDto>('/movements', payload);
        return { movement: res.data, correlationId: res.correlationId };
    }

    // PUT
    async updateAccountAlias(accountId: string, alias: string): Promise<Account> {
        const { data } = await this.api.put<Account>(`/accounts/${accountId}`, { alias });
        return data;
    }

    // DELETE con manejo específico de HttpError
    async deleteMovement(id: string): Promise<void> {
        try {
            await this.api.delete<void>(`/movements/${id}`);
        } catch (err) {
            if (isHttpError(err) && err.status === 404) {
                return;
            }
            throw err;
        }
    }
}
```

> Al operar solo con `injectApiClient()`, la caché interna permanece vacía y puedes integrarlo libremente con Signals propios, RxJS (`from(...)`), NgRx o TanStack Angular Query.

### 3. Estado de carga global (`injectHttpLoading`)

Expone un `Signal<boolean>` reactivo (`true` mientras haya al menos una petición HTTP rastreada en vuelo) y se desuscribe automáticamente en `DestroyRef`:

```ts
import { Component } from '@angular/core';
import { injectHttpLoading } from '@bank/http-angular';

@Component({
    selector: 'bank-shell',
    template: `
        @if (isGlobalLoading()) {
            <div class="top-progress-bar" aria-busy="true">Cargando...</div>
        }
        <router-outlet />
    `,
})
export class AppShellComponent {
    readonly isGlobalLoading = injectHttpLoading();
}
```

Para peticiones silenciosas que no deben activar la barra global (por ejemplo, telemetría), pasa `{ trackLoading: false }` en las opciones de `api.get/post(...)`.

---

## Configuración avanzada (`withHttp*`)

Cuando necesites interceptores, reintentos, transformación de mensajes de negocio u observadores globales de error (logging, telemetría, redirección `401`), compone features sobre `provideHttpPlatform(...)`:

```ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
} from '@bank/http-angular';

import { AuthService } from './auth.service';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform(
            {
                baseUrl: 'http://localhost:3001/api',
                timeoutMs: 8_000,
                headers: { 'X-Channel': 'web' },
                credentials: 'include',
            },
            withHttpRetry({ maxAttempts: 2 }),
            withHttpInterceptors([
                (req, next) => {
                    const token = inject(AuthService).token();
                    return token
                        ? next({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } })
                        : next(req);
                },
            ]),
            withHttpErrorMapper((error) =>
                error.status === 503
                    ? error.with({ message: 'Servicio temporalmente no disponible. Intenta nuevamente.' })
                    : error,
            ),
            withHttpErrorHandler((error) => {
                const router = inject(Router);
                if (error.status === 401 && router.url !== '/login') {
                    void router.navigateByUrl('/login');
                }
            }),
        ),
    ],
};
```

### Reglas del pipeline

- **Orden de ejecución:** los interceptores registrados con `withHttpInterceptors(...)` envuelven al ciclo de reintentos (`interceptores → retry → transport`). Entre sí, los interceptores se ejecutan en orden de registro (modelo cebolla). El orden en que listes `withHttpRetry` y `withHttpInterceptors` dentro de `provideHttpPlatform(...)` no altera esta jerarquía: cada petición pasa una vez por los interceptores y los reintentos repiten los intentos de transporte sobre la petición normalizada (solo en errores transitorios y métodos idempotentes `GET`/`PUT`/`DELETE` por defecto).
- **`withHttpErrorMapper` vs `withHttpErrorHandler`:**
    - `withHttpErrorMapper` **transforma** el `HttpError` (por ejemplo, con `error.with({ message })`) antes de que llegue al consumidor y al handler.
    - `withHttpErrorHandler` **solo observa** el error (logging, telemetría, redirección `401`) sin alterar ni ocultar el `HttpError` lanzado.
- **Contexto de inyección:** `withHttpInterceptors`, `withHttpErrorMapper` y `withHttpErrorHandler` se invocan dentro de `runInInjectionContext`: llama a `inject(...)` de forma **síncrona, antes del primer `await`**, para evitar `NG0203`.
- **Sin colisiones en migraciones con Angular `HttpClient`:** todos los features llevan prefijo `withHttp*` y los tipos con homónimo en `@angular/core` o `@angular/common/http` llevan prefijo (`HttpResourceRef`, `HttpResourceStatus`, `HttpPlatformInterceptor`, `HttpPlatformResponse`).

---

## Manejo de errores (`HttpError`)

Todos los fallos se normalizan a `HttpError` (`code`, `message`, `status`, `details`, `correlationId`, `retryable`) y se verifican de forma segura entre módulos con `isHttpError(err)`:

| `HttpError.code`    | Cuándo aparece                                                                                          | `retryable` por defecto |
| ------------------- | ------------------------------------------------------------------------------------------------------- | :---------------------: |
| `NETWORK_ERROR`     | Sin conexión, DNS o fallo de red en `fetch`                                                             |           Sí            |
| `TIMEOUT_ERROR`     | Se superó `timeoutMs` en un intento                                                                     |           Sí            |
| `ABORTED_ERROR`     | Cancelación intencional (`AbortSignal`, cambio de ruta o desmontaje; no dispara `withHttpErrorHandler`) |           No            |
| `HTTP_CLIENT_ERROR` | Respuesta `4xx` (`429` sí es `retryable`; `400`/`401`/`403`/`404`/`422` no)                             |       Solo `429`        |
| `HTTP_SERVER_ERROR` | Respuesta `5xx` (`502`/`503`/`504` sí son `retryable`; `500` no)                                        |   `502`, `503`, `504`   |
| `PARSE_ERROR`       | Respuesta `application/json` inválida o fallo en el mapper/validador `parse`                            |           No            |
| `UNKNOWN_ERROR`     | Error de serialización del body o fallo no clasificado de un transporte/interceptor custom              |           No            |

---

## Funcionalidades adicionales: capa reactiva con Signals (opcional)

Además del cliente HTTP base, `@bank/http-angular` ofrece primitivas opcionales de **server state mínimo** sobre Signals (deduplicación de lecturas en vuelo, caché compartida por clave, cancelación automática e invalidación; sin `staleTime`, GC por timers ni _optimistic updates_). Úsalas cuando quieras reactividad lista en componentes sin instalar una librería externa de estado.

### Lectura reactiva (`injectResource`)

Alineado al estilo declarativo de `httpResource` de Angular: acepta una URL directa o un descriptor `ResourceRequest` (estático o función reactiva de Signals), deriva la clave de caché automáticamente, gestiona la cancelación por `AbortSignal` y expone `data()` ya desenvuelto:

```ts
import { Component, input, signal } from '@angular/core';
import { injectResource } from '@bank/http-angular';

@Component({
    selector: 'bank-account-detail',
    template: `
        @if (account.isLoading()) {
            <p>Cargando cuenta...</p>
        } @else if (account.error(); as err) {
            <p>{{ err.message }} (Ref: {{ err.correlationId }})</p>
            <button type="button" (click)="account.reload()">Reintentar</button>
        } @else if (account.data(); as data) {
            <h2>{{ data.alias }}</h2>
            <p>Saldo: {{ data.balance }} {{ data.currency }}</p>
        }
    `,
})
export class AccountDetailComponent {
    readonly id = input.required<string>();
    readonly typeFilter = signal<'DEBIT' | 'CREDIT'>('DEBIT');

    // Forma corta por URL
    readonly account = injectResource<Account>(() => `/accounts/${this.id()}`);

    // Descriptor reactivo con params, headers y mapeo/validación opcional (`parse`)
    readonly movements = injectResource(
        () => ({
            url: '/movements',
            params: { type: this.typeFilter() },
            headers: { 'X-Channel': 'web' },
            credentials: 'include',
        }),
        { parse: (raw) => (raw as MovementDto[]).map(mapMovementDto) },
    );
}
```

> Para orquestar múltiples peticiones en un solo recurso existe también la sobrecarga avanzada con fetcher `(http, key, signal) => ...`, donde `http` ya incluye cancelación automática y desenvuelve `HttpPlatformResponse<T>` sin `async/await`.

### Mutaciones reactivas (`injectMutation`)

Recibe un callback DI-aware `() => ({ ... })` (o un objeto directo) con `request` declarativo (`POST` por defecto) o `mutationFn` (para delegar a tu servicio `BankingApiService` o usar `http`):

```ts
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { injectMutation } from '@bank/http-angular';

@Component({
    selector: 'bank-movement-form',
    template: `
        <button type="button" (click)="submit()" [disabled]="createMovement.isPending()">
            {{ createMovement.isPending() ? 'Registrando...' : 'Registrar movimiento' }}
        </button>
        @if (createMovement.error(); as err) {
            <p role="alert">{{ err.message }} (Ref: {{ err.correlationId }})</p>
        }
    `,
})
export class MovementFormComponent {
    readonly createMovement = injectMutation(() => {
        const router = inject(Router);
        return {
            request: (payload: CreateMovementDto) => ({
                url: '/movements',
                method: 'POST',
                body: payload,
            }),
            parse: (raw) => mapMovementDto(raw as MovementDto),
            // Opcional: refresca recursos activos bajo '/movements' al completarse con éxito
            invalidates: ['/movements'],
            onSuccess: (created) => void router.navigate(['/movements', created.id]),
        };
    });

    submit(): void {
        this.createMovement.mutate({ accountId: 'acc-1', type: 'DEBIT', amount: 120, description: 'Pago' });
    }
}
```

> **Ciclo de vida ante desmontaje:** si el componente se destruye con una mutación en vuelo, el adaptador **no aborta** la escritura bancaria ni omite `invalidates` (la caché compartida se refresca si el servidor aceptó la operación), pero sí **suprime los callbacks ligados al componente** (`onSuccess`, `onError`, `onCallbackError`) para evitar toasts o navegaciones fantasma.

### Control directo de caché y sesión (`injectPlatformClient`)

Útil para invalidación manual (`client.invalidate('/accounts')`) o limpieza completa de caché y peticiones activas al cerrar sesión (`client.clear()`):

```ts
const platform = injectPlatformClient();

function logout(): void {
    platform.clear();
}
```

---

## Testing con `TestBed`

Inyecta un `HttpTransport` determinista en `provideHttpPlatform({ transport })` para probar servicios o componentes sin red real:

```ts
import { TestBed } from '@angular/core/testing';
import { injectApiClient, injectResource, provideHttpPlatform, type HttpTransport } from '@bank/http-angular';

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

// Uso base con injectApiClient()
const api = TestBed.runInInjectionContext(() => injectApiClient());
const { data } = await api.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);

// Capa reactiva con injectResource() (en modo zoneless, dispara el effect antes de verificar)
const accounts = TestBed.runInInjectionContext(() => injectResource<Account[]>('/accounts'));
TestBed.tick();
await new Promise((resolve) => setTimeout(resolve, 0));

expect(accounts.status()).toBe('success');
expect(accounts.data()).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```

---

## Compatibilidad y versionamiento

| Paquete / Runtime       | Versión soportada                                |
| ----------------------- | ------------------------------------------------ |
| `@angular/core`         | `>= 20.0.0` (probado en Angular 22 _zoneless_)   |
| `@bank/http-core`       | Misma versión que este paquete (versionado fijo) |
| Node.js (SSR / tooling) | `>= 20.0.0`                                      |

- Estrategia de versionamiento SemVer y deprecaciones: [ADR-003](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/003-versioning-and-evolution.md).
- Decisiones de diseño del adaptador (`effect()` vs `resource()` nativo, `runInInjectionContext`, empaquetado): [ADR-005](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/005-angular-adapter-signals-and-di.md).
