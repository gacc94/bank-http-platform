# @bank-http/angular

Adaptador de [`@bank-http/core`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-core#readme) para Angular 20+ (standalone, Signals y _zoneless_).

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

> Requiere `@angular/core >= 20.0.0 < 23.0.0`.

## Inicio rápido

### 1. Configurar el provider en `app.config.ts`

```ts
import type { ApplicationConfig } from '@angular/core';
import { provideHttpPlatform } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
    providers: [
        provideHttpPlatform({
            baseUrl: 'http://localhost:3001/api',
        }),
    ],
};
```

### 2. Usar el cliente en un servicio (`GET`, `POST`, `PUT`, `DELETE`)

```ts
import { Injectable } from '@angular/core';
import { injectApiClient } from '@bank-http/angular';

@Injectable({ providedIn: 'root' })
export class AccountsApiService {
    private readonly api = injectApiClient();

    async getAccounts(): Promise<Account[]> {
        const { data } = await this.api.get<Account[]>('/accounts');
        return data;
    }

    async createMovement(payload: CreateMovementDto): Promise<Movement> {
        const { data } = await this.api.post<Movement>('/movements', payload);
        return data;
    }

    async updateAlias(id: string, alias: string): Promise<Account> {
        const { data } = await this.api.put<Account>(`/accounts/${id}`, { alias });
        return data;
    }

    async deleteMovement(id: string): Promise<void> {
        await this.api.delete<void>(`/movements/${id}`);
    }
}
```

## Documentación completa

Consulta la **[Guía completa de `@bank-http/angular`](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/angular.md)** para `withHttp*` (interceptores, reintentos, `errorMapper`, `onError` con DI), validación con **Standard Schema v1** (Zod, Valibot, ArkType, Effect), carga global (`injectHttpLoading`), Signals reactivos (`injectResource`, `injectMutation`) y testing con `TestBed`.

## Compatibilidad

| Paquete / Runtime | Versión soportada    |
| ----------------- | -------------------- |
| `@angular/core`   | `>= 20.0.0 < 23.0.0` |
| `@bank-http/core` | Misma versión        |
| Node.js           | `>= 20.0.0`          |
