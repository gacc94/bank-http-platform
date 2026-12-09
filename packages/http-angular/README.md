# @bank/http-angular

Adaptador delgado basado en **Angular Signals e Inyección de Dependencias funcional** para consumir la capa HTTP y el estado reactivo mínimo de `@bank/http-core` en aplicaciones Angular **v20+** (_standalone_ y _zoneless_).

Toda la lógica de transporte, interceptores, resiliencia, normalización de errores (`HttpError`) y gestión de recursos/caché vive en `@bank/http-core`; este paquete únicamente la conecta al sistema de DI, Signals y ciclo de vida (`DestroyRef`) de Angular.

---

## Instalación

Configura el registro privado del scope `@bank` en el `.npmrc` de tu proyecto (si aplica):

```ini
# Ejemplo de registro privado corporativo
@bank:registry=https://registry.example.internal/npm/
```

Instala el paquete:

```bash
pnpm add @bank/http-angular
```

> `@bank/http-core` se instala automáticamente como dependencia y `@angular/core >= 20.0.0` es `peerDependency`. Importa `HttpError` e `isHttpError` directamente desde `@bank/http-angular` para evitar copias duplicadas en tu aplicación.

---

## Quick Start

### 1. Registrar el provider en `app.config.ts`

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

### 2. Leer datos reactivamente (`injectResource`)

En el caso común (`GET`), pasa solo la URL (estática o función reactiva de Signals); la clave de caché se deriva automáticamente de la URL y `data()` entrega el payload desenvuelto:

```ts
import { Component, input } from '@angular/core';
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
    readonly account = injectResource<Account>(() => `/accounts/${this.id()}`);
}
```

Para consultas con parámetros, headers o mapeo/validación de respuesta (`parse`), pasa un descriptor reactivo `ResourceRequest` (alineado al estilo de `httpResource` de Angular, sin escribir `http`, `signal` ni `async/await`):

```ts
readonly movements = injectResource(
    () => ({
        url: '/movements',
        params: { type: this.typeFilter() },
        headers: { 'X-Channel': 'web' },
        credentials: 'include',
    }),
    // Opcional: mapea DTO -> dominio o valida con un esquema (ej. Zod `schema.parse`)
    { parse: (raw) => (raw as MovementDto[]).map(mapMovementDto) },
);
```

> Para casos avanzados (orquestar múltiples peticiones en un solo recurso), existe también la sobrecarga con fetcher personalizado `(http, key, signal) => ...`, donde `http` ya incluye cancelación automática por `AbortSignal` y desenvuelve `HttpPlatformResponse<T>` sin `async/await`.
>
> Nota: `api.get()` devuelve el envoltorio `HttpPlatformResponse<T>` (`data`, `status`, `headers`, `correlationId`) para código imperativo/servicios, mientras que `injectResource().data()` expone `T` ya desenvuelto para ergonomía en templates.

### 3. Registrar mutaciones con invalidación (`injectMutation`)

Recibe un callback DI-aware `() => ({ ... })` (o un objeto directo) con `request` declarativo (por defecto `POST`, simétrico a `injectResource`) o `mutationFn` (para delegar a un repositorio/servicio o usar `http`):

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
            // Opcional — prefijo por segmento: refresca '/movements', '/movements/42'
            // y ['/movements', { ... }], sin afectar rutas hermanas como '/movements-archive'.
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

---

## Configuración y features

- **Orden de ejecución del pipeline:** los interceptores registrados con `withHttpInterceptors(...)` envuelven al ciclo de reintentos (`interceptores → retry → transport`). Entre sí, los interceptores se ejecutan en orden de registro (modelo cebolla). El orden en que listes `withHttpRetry` y `withHttpInterceptors` dentro de `provideHttpPlatform(...)` no altera esta jerarquía: cada petición pasa una vez por los interceptores y los reintentos repiten los intentos de transporte sobre la petición normalizada (solo en errores transitorios y métodos idempotentes `GET`/`PUT`/`DELETE` por defecto).
- **`withHttpErrorMapper` vs `withHttpErrorHandler`:**
    - `withHttpErrorMapper` **transforma** el `HttpError` (por ejemplo, para traducir mensajes de negocio con `error.with({ message })`) antes de que llegue al consumidor y al handler.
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
| `PARSE_ERROR`       | El backend respondió `application/json` inválido                                                        |           No            |
| `UNKNOWN_ERROR`     | Error de serialización del body o fallo no clasificado de un transporte/interceptor custom              |           No            |

---

## Estado de carga global (`injectHttpLoading`)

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

## Coexistencia con TanStack u otro gestor de estado (`injectApiClient`)

`@bank/http-core` incluye un server state mínimo (lectura compartida, deduplicación, cancelación e `invalidates`; sin `staleTime`, GC por timers ni _optimistic updates_). Si tu equipo ya utiliza TanStack Angular Query, NgRx o RxJS, puedes adoptar únicamente la capa HTTP estandarizada (interceptores, `HttpError`, `X-Correlation-Id` y loading global) inyectando `injectApiClient()` dentro de un servicio o componente:

```ts
import { Injectable } from '@angular/core';
import { injectApiClient } from '@bank/http-angular';

@Injectable({ providedIn: 'root' })
export class AccountsRepository {
    private readonly api = injectApiClient();

    // Compatible con queryFn de TanStack Angular Query: ({ signal }) => repo.getAll(signal)
    async getAll(signal?: AbortSignal): Promise<Account[]> {
        const response = await this.api.get<Account[]>('/accounts', { signal });
        return response.data;
    }
}
```

---

## Testing con `TestBed`

Inyecta un `HttpTransport` determinista en `provideHttpPlatform({ transport })` para probar componentes o servicios sin red real:

```ts
import { TestBed } from '@angular/core/testing';
import { injectResource, provideHttpPlatform, type HttpTransport } from '@bank/http-angular';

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

const accounts = TestBed.runInInjectionContext(() => injectResource<Account[]>('/accounts'));

// En modo zoneless, dispara el effect y espera a que resuelva la promesa antes de verificar.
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
