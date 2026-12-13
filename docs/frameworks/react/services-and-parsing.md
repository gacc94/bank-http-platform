# Servicios, Repositorios y Parseo en `@bank-http/react`

Guía para construir repositorios HTTP y hooks desacoplados con `useApiClient()`, `encodePath`, `AbortSignal` y validación de respuestas con **Standard Schema v1** (`zod/mini`, Valibot, ArkType, Effect) o funciones puras.

## 1. Definir schemas de respuesta (`zod/mini`)

```ts
// infrastructure/http/mappers/movement.mapper.ts
import * as z from 'zod/mini';

const finiteAmountSchema = z
    .pipe(
        z.union([z.number(), z.string().check(z.trim(), z.minLength(1))]),
        z.transform((value) => Number(value)),
    )
    .check(z.refine((value) => Number.isFinite(value), 'Expected a finite numeric amount'));

export const movementSchema = z.object({
    id: z.string(),
    accountId: z.string(),
    type: z.enum(['DEBIT', 'CREDIT']),
    amount: finiteAmountSchema,
    currency: z.enum(['PEN', 'USD']),
    description: z.string(),
    date: z.string(),
});

export const movementsSchema = z.array(movementSchema);
```

> Compatible directamente con **Zod** (`3.24+`/`v4`/`zod/mini`), **Valibot** (`v1+`), **ArkType** (`v2+`), **Effect Schema** (`Schema.standardSchemaV1(schema)`) o funciones puras `(raw: unknown) => T`. Ver [Parseo y Standard Schema v1 en Core](../core/parsing-and-schemas.md).

## 2. Repositorio HTTP puro sobre `ApiClient`

Desacoplar el repositorio recibiendo `api: ApiClient` permite testearlo sin montar componentes React:

```ts
// infrastructure/http/repositories/http-movements.repository.ts
import { encodePath, type ApiClient } from '@bank-http/react';

import type { CreateMovementInput, Movement, MovementFilter } from '../../../domain/models/movement.model';
import type { MovementsRepository } from '../../../domain/ports/movements.repository';
import { movementSchema, movementsSchema } from '../mappers/movement.mapper';

export function createHttpMovementsRepository(api: ApiClient): MovementsRepository {
    return {
        async listMovements(filter?: MovementFilter, signal?: AbortSignal): Promise<Movement[]> {
            const { data } = await api.get('/movements', {
                params: { accountId: filter?.accountId, type: filter?.type },
                signal,
                parse: movementsSchema, // inferencia automática + Standard Schema v1
            });
            return data;
        },

        async getMovementById(id: string, signal?: AbortSignal): Promise<Movement> {
            const { data } = await api.get(encodePath`/movements/${id}`, {
                signal,
                parse: movementSchema,
            });
            return data;
        },

        async createMovement(input: CreateMovementInput): Promise<Movement> {
            const { data } = await api.post('/movements', input, {
                parse: movementSchema,
            });
            return data;
        },

        async deleteMovement(id: string): Promise<void> {
            await api.delete<void>(encodePath`/movements/${id}`);
        },
    };
}
```

## 3. Composición dentro de React (`useApiClient`)

```tsx
import { useApiClient } from '@bank-http/react';
import { useMemo } from 'react';

import { createHttpMovementsRepository } from '../infrastructure/http/repositories/http-movements.repository';

export function useMovementsRepository() {
    const api = useApiClient();
    return useMemo(() => createHttpMovementsRepository(api), [api]);
}
```

> Si usas `useResource('/movements', { parse: z.object(...) })` creando el schema _inline_ dentro del render, `@bank-http/react` lo estabiliza automáticamente mediante `ParseHolder` para no invalidar la caché ni provocar re-fetches.

## Siguiente paso

Usa los hooks reactivos opcionales y tests con `renderHook` en [Hooks reactivos y Testing](./hooks-and-testing.md).
