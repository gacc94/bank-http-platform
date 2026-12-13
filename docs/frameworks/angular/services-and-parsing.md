# Servicios, Repositorios y Parseo en `@bank-http/angular`

Guía para estructurar servicios o repositorios hexagonales usando `injectApiClient()`, rutas seguras (`encodePath`), cancelación (`AbortSignal`) y validación de respuestas con **Standard Schema v1** (`zod/mini`, Valibot, ArkType, Effect) o funciones puras.

## 1. Definir schemas de respuesta (Anti-Corruption Layer)

Usa **`zod/mini`** (Zod v4 tree-shakable) para mantener el bundle de Angular ligero sin exceder budgets:

```ts
// infrastructure/http/mappers/account.mapper.ts
import * as z from 'zod/mini';

import type { Account } from '../../../domain/models/account.model';

const finiteAmountSchema = z
    .pipe(
        z.union([z.number(), z.string().check(z.trim(), z.minLength(1))]),
        z.transform((value) => Number(value)),
    )
    .check(z.refine((value) => Number.isFinite(value), 'Expected a finite numeric amount'));

export const accountSchema = z.object({
    id: z.string(),
    alias: z.string(),
    number: z.string(),
    currency: z.enum(['PEN', 'USD']),
    balance: finiteAmountSchema,
    status: z.enum(['ACTIVE', 'BLOCKED']),
});

export const accountsSchema = z.array(accountSchema);
```

> También puedes pasar schemas de **Valibot v1+**, **ArkType v2+** directamente, **Effect Schema** vía `Schema.standardSchemaV1(schema)`, o una función pura `(raw: unknown) => Account`. Ver [Parseo y Standard Schema v1 en Core](../core/parsing-and-schemas.md).

## 2. Repositorio HTTP con `injectApiClient()`

```ts
// infrastructure/http/repositories/http-accounts.repository.ts
import { Injectable } from '@angular/core';
import { encodePath, injectApiClient, isHttpError } from '@bank-http/angular';

import type { Account, AccountFilter } from '../../../domain/models/account.model';
import { AccountsRepository } from '../../../domain/ports/accounts.repository';
import { accountSchema, accountsSchema } from '../mappers/account.mapper';

@Injectable()
export class HttpAccountsRepository extends AccountsRepository {
    private readonly api = injectApiClient();

    override async findAll(filter?: AccountFilter, signal?: AbortSignal): Promise<Account[]> {
        const { data } = await this.api.get('/accounts', {
            params: { status: filter?.status, currency: filter?.currency },
            signal,
            parse: accountsSchema, // inferencia automática + validación Standard Schema v1
        });
        return data;
    }

    override async findById(id: string, signal?: AbortSignal): Promise<Account> {
        const { data } = await this.api.get(encodePath`/accounts/${id}`, {
            signal,
            parse: accountSchema,
        });
        return data;
    }

    override async updateAlias(id: string, alias: string): Promise<Account> {
        const { data } = await this.api.put(encodePath`/accounts/${id}`, { alias }, { parse: accountSchema });
        return data;
    }

    override async deleteIfExists(id: string): Promise<void> {
        try {
            await this.api.delete<void>(encodePath`/accounts/${id}`);
        } catch (err) {
            if (isHttpError(err) && err.status === 404) {
                return;
            }
            throw err;
        }
    }
}
```

## 3. Enlazar el puerto con un provider modular

```ts
// infrastructure/http/http-platform.providers.ts
import { makeEnvironmentProviders, type EnvironmentProviders } from '@angular/core';
import {
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
} from '@bank-http/angular';

import { AccountsRepository } from '../../domain/ports/accounts.repository';
import { HttpAccountsRepository } from './repositories/http-accounts.repository';

export function provideAccountsHttp(): EnvironmentProviders {
    return makeEnvironmentProviders([
        provideHttpPlatform(
            { baseUrl: '/api', timeoutMs: 8_000 },
            withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([authInterceptor]),
            withHttpErrorMapper([problemDetailsMapper, bankingErrorMapper]),
            withHttpErrorHandler([analyticsErrorHandler, navigationErrorHandler]),
        ),
        { provide: AccountsRepository, useClass: HttpAccountsRepository },
    ]);
}
```

## Siguiente paso

Usa Signals reactivos, indicador global de carga y tests con `TestBed` en [Signals y Testing](./signals-and-testing.md).
