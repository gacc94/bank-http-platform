# @bank-http/angular

> **HTTP bancario idiomático para Angular 20+ en 2 pasos.** Standalone, DI funcional, Signals nativos y _zoneless_ sin pelearte con configuraciones repetitivas.

Olvídate de reescribir interceptores, normalización de errores, timeouts y estados de carga en cada microfrontend. `@bank-http/angular` conecta tu app Angular con **`@bank-http/core`** usando `provideHttpPlatform(...)`, `injectApiClient()` y `injectHttpLoading()` — y convive **sin colisiones** con `@angular/common/http` si estás migrando de forma incremental.

---

## Por qué les gusta a los equipos Angular

- **Adopción en 30 segundos**: 1 provider en `app.config.ts` y listo para inyectar con `injectApiClient()`.
- **100% compatible con Angular moderno**: _standalone_, _zoneless_, Signals y `@Service()` / `@Injectable()`.
- **Convive con `HttpClient` sin choques**: prefijo `withHttp*` en todos los features y tipos sin colisiones con `@angular/common/http`.
- **Seguro para banca por defecto**: _full jitter_, `Retry-After` (`429`/`503`), `408` reintentable, `deadlineMs` total y `POST` nunca reintenta salvo opt-in (con `Idempotency-Key` automático).
- **Un solo contrato de error (`HttpError`)** + validación/mapeo inline con `parse` en `api.get()`/`api.post()`.
- **Capa reactiva opcional**: usa solo `injectApiClient()` en tus repositorios hexagonales, o sube a `injectResource()` / `injectMutation()` cuando quieras caché y reactividad lista en componentes.

---

## Instalación

**pnpm**

```bash
pnpm add @bank-http/angular
```

**npm**

```bash
npm install @bank-http/angular
```

**yarn**

```bash
yarn add @bank-http/angular
```

> Disponible en npmjs sin configuración adicional. Si consumes desde un registro corporativo privado, configura el scope `@bank-http` en tu `.npmrc`:
>
> ```ini
> @bank-http:registry=https://registry.example.internal/npm/
> ```
>
> `@bank-http/core` se instala automáticamente como dependencia y `@angular/core >= 20.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` desde `@bank-http/angular` para evitar copias duplicadas.

---

## Quick Start en 30 segundos

### 1. Registra el provider en `app.config.ts`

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

### 2. Haz peticiones con `injectApiClient()`

`injectApiClient()` te da el cliente HTTP puro (`get`, `post`, `put`, `delete`, `request`) **sin caché ni estado implícito** — ideal para servicios o repositorios hexagonales:

```ts
import { Service } from '@angular/core';
import { injectApiClient, isHttpError } from '@bank-http/angular';

@Service()
export class BankingApiService {
    private readonly api = injectApiClient();

    // GET con query params (valores undefined/null se omiten automáticamente)
    async getMovements(type?: 'DEBIT' | 'CREDIT'): Promise<Movement[]> {
        const { data } = await this.api.get<Movement[]>('/movements', {
            params: { type },
        });
        return data;
    }

    // GET con validación/mapeo inline (`parse` infiere el tipo de retorno)
    async getAccounts(): Promise<Account[]> {
        const { data } = await this.api.get('/accounts', {
            parse: (raw) => (raw as AccountDto[]).map(mapAccountDto),
        });
        return data;
    }

    // POST tipado con acceso a metadatos (`correlationId`, `status`, `durationMs`)
    async createMovement(payload: CreateMovementDto) {
        const res = await this.api.post<Movement, CreateMovementDto>('/movements', payload);
        return { movement: res.data, correlationId: res.correlationId };
    }

    // PUT
    async updateAccountAlias(accountId: string, alias: string): Promise<Account> {
        const { data } = await this.api.put<Account>(`/accounts/${accountId}`, { alias });
        return data;
    }

    // DELETE con manejo tipado de HttpError
    async deleteMovement(id: string): Promise<void> {
        try {
            await this.api.delete<null>(`/movements/${id}`);
        } catch (err) {
            if (isHttpError(err) && err.status === 404) {
                return;
            }
            throw err;
        }
    }
}
```

> Usando solo `injectApiClient()`, la caché interna permanece vacía y puedes combinarlo libremente con Signals propios, RxJS (`from(...)`), NgRx o TanStack Angular Query.

### 3. Barra de carga global en 1 línea (`injectHttpLoading`)

Expone un `Signal<boolean>` que se actualiza automáticamente y se limpia solo en `DestroyRef`:

```ts
import { Component } from '@angular/core';
import { injectHttpLoading } from '@bank-http/angular';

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

> Para peticiones silenciosas (telemetría, polling), pasa `{ trackLoading: false }` en `api.get/post(...)`.

---

## Configuración para producción (`withHttp*`)

Compone resiliencia, interceptores con DI, mapeo de mensajes de negocio y observadores globales en el mismo estilo funcional de Angular:

```ts
import { ApplicationConfig, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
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
                timeoutMs: 8_000, // por intento
                deadlineMs: 20_000, // total incluyendo reintentos y backoff
                headers: { 'X-Channel': 'web' },
                credentials: 'include',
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

### Reglas rápidas del pipeline

- **Orden fijo y predecible:** `interceptores → retry → transport` (sin importar el orden en que listes `withHttp*`).
- **Contexto de inyección:** `withHttpInterceptors`, `withHttpErrorMapper` y `withHttpErrorHandler` corren dentro de `runInInjectionContext`; llama a `inject(...)` de forma **síncrona, antes del primer `await`**.
- **`withHttpErrorMapper` vs `withHttpErrorHandler`:** el _mapper_ transforma el `HttpError` (con `error.with(...)`); el _handler_ solo observa (telemetría, redirección `401`) sin tapar ni alterar el error.

---

## Manejo de errores (`HttpError`)

Todos los fallos llegan normalizados como `HttpError` (`code`, `message`, `status`, `details`, `correlationId`, `retryable`) y se validan con `isHttpError(err)`:

| `HttpError.code`    | Cuándo aparece                                                                                          | Reintentable por defecto         |
| ------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `NETWORK_ERROR`     | Sin conexión, DNS o fallo de red en `fetch`                                                             | Sí                               |
| `TIMEOUT_ERROR`     | Venció `timeoutMs` por intento o `deadlineMs` total                                                     | Sí (intento) / No (`deadlineMs`) |
| `ABORTED_ERROR`     | Cancelación intencional (`AbortSignal`, cambio de ruta o desmontaje; no dispara `withHttpErrorHandler`) | No                               |
| `HTTP_CLIENT_ERROR` | Respuestas `4xx` (`408` y `429` reintentables; `400`/`401`/`403`/`404`/`422` no)                        | Solo `408` y `429`               |
| `HTTP_SERVER_ERROR` | Respuestas `5xx` (`502`/`503`/`504` reintentables, incluso si el gateway devolvió HTML)                 | `502`, `503`, `504`              |
| `PARSE_ERROR`       | JSON corrupto en `2xx` o excepción en el validador/mapper `parse`                                       | No                               |
| `UNKNOWN_ERROR`     | Body no serializable o fallo no clasificado de un transporte/interceptor custom                         | No                               |

---

## Capa reactiva con Signals (opcional)

Si quieres lecturas reactivas con deduplicación, caché compartida, cancelación automática e invalidación **sin instalar otra librería de estado**, usa `injectResource`, `injectMutation` e `injectPlatformClient`:

### Lectura reactiva (`injectResource`)

Alineado al estilo declarativo de `httpResource` de Angular:

```ts
import { Component, input, signal } from '@angular/core';
import { injectResource } from '@bank-http/angular';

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

    // Forma corta por URL reactiva
    readonly account = injectResource<Account>(() => `/accounts/${this.id()}`);

    // Descriptor declarativo con params + parse
    readonly movements = injectResource(
        () => ({
            url: '/movements',
            params: { type: this.typeFilter() },
            credentials: 'include',
        }),
        { parse: (raw) => (raw as MovementDto[]).map(mapMovementDto) },
    );
}
```

### Mutaciones reactivas (`injectMutation`)

```ts
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { injectMutation } from '@bank-http/angular';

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
            invalidates: ['/movements'],
            onSuccess: (created) => void router.navigate(['/movements', created.id]),
        };
    });

    submit(): void {
        this.createMovement.mutate({ accountId: 'acc-1', type: 'DEBIT', amount: 120, description: 'Pago' });
    }
}
```

> **Seguro al desmontar:** si el componente se destruye mientras un `POST` está en vuelo, la escritura no se aborta y `invalidates` sigue refrescando la caché compartida, pero los callbacks de UI (`onSuccess`/`onError`) se suprimen para evitar navegación o toasts fantasma.

### Limpieza de sesión (`injectPlatformClient`)

```ts
const platform = injectPlatformClient();

function logout(): void {
    platform.clear(); // cancela peticiones activas y purga toda la caché
}
```

---

## Testing en 5 líneas con `TestBed`

Inyecta un `HttpTransport` en memoria — sin servidor ni mocks globales de `fetch`:

```ts
import { TestBed } from '@angular/core/testing';
import { injectApiClient, injectResource, provideHttpPlatform, type HttpTransport } from '@bank-http/angular';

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

// Capa base con injectApiClient()
const api = TestBed.runInInjectionContext(() => injectApiClient());
const { data } = await api.get<Account[]>('/accounts');
expect(data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);

// Capa reactiva con injectResource() (modo zoneless)
const accounts = TestBed.runInInjectionContext(() => injectResource<Account[]>('/accounts'));
TestBed.tick();
await new Promise((resolve) => setTimeout(resolve, 0));
expect(accounts.data()).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
```

---

## Compatibilidad y referencias

| Paquete / Runtime       | Versión soportada                                |
| ----------------------- | ------------------------------------------------ |
| `@angular/core`         | `>= 20.0.0` (probado en Angular 22 _zoneless_)   |
| `@bank-http/core`       | Misma versión que este paquete (versionado fijo) |
| Node.js (SSR / tooling) | `>= 20.0.0`                                      |

- Estrategia de versionamiento SemVer y deprecaciones: [ADR-003](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/003-versioning-and-evolution.md).
- Decisiones de diseño del adaptador Angular: [ADR-005](https://github.com/gacc94/bank-http-platform/blob/main/docs/adr/005-angular-adapter-signals-and-di.md).
