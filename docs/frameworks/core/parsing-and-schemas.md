# Parseo de respuestas y Standard Schema v1 en `@bank-http/core`

La opción `parse` actúa como **Anti-Corruption Layer** dentro del pipeline HTTP: valida y transforma `response.data` antes de que llegue al dominio, con inferencia automática de TypeScript y cero dependencias runtime en `@bank-http/core`.

## Compatibilidad con librerías de schemas

`options.parse` acepta `ResponseParser<TData>`: tanto funciones síncronas `(raw: unknown) => TData` como cualquier esquema **Standard Schema v1** (`~standard`):

| Librería                              | Cómo se pasa a `parse`                              | Ejemplo                                             |
| ------------------------------------- | --------------------------------------------------- | --------------------------------------------------- |
| **Zod** (`3.24+` / `v4` / `zod/mini`) | Directo                                             | `{ parse: AccountSchema }`                          |
| **Valibot** (`v1+`)                   | Directo                                             | `{ parse: AccountSchema }`                          |
| **ArkType** (`v2+`)                   | Directo (prioriza `~standard` sobre firma callable) | `{ parse: AccountSchema }`                          |
| **Effect Schema**                     | Envolviendo con `Schema.standardSchemaV1`           | `{ parse: Schema.standardSchemaV1(AccountSchema) }` |
| **Función pura** (sin librería)       | Directo                                             | `{ parse: toAccount }`                              |

## 1. Ejemplo con Zod v4 (`zod/mini` recomendado en frontend)

Usar `zod/mini` mantiene el bundle de producción ligero y soporta transformaciones completas (`result.value`):

```ts
import { encodePath } from '@bank-http/core';
import * as z from 'zod/mini';

const finiteAmount = z
    .pipe(
        z.union([z.number(), z.string().check(z.trim(), z.minLength(1))]),
        z.transform((value) => Number(value)),
    )
    .check(z.refine((n) => Number.isFinite(n), 'Expected finite amount'));

export const AccountSchema = z.object({
    id: z.string(),
    alias: z.string(),
    currency: z.enum(['PEN', 'USD']),
    balance: finiteAmount,
});

export const AccountsSchema = z.array(AccountSchema);

// Inferencia automática de `data` sin pasar genéricos manuales:
const { data: accounts } = await api.get('/accounts', { parse: AccountsSchema });
const { data: account } = await api.get(encodePath`/accounts/${accountId}`, { parse: AccountSchema });
```

## 2. Ejemplo con función pura (cero librerías externas)

```ts
function parseAccount(raw: unknown): Account {
    if (typeof raw !== 'object' || raw === null || typeof (raw as { id?: unknown }).id !== 'string') {
        throw new Error('Invalid account payload');
    }
    return raw as Account;
}

const { data } = await api.get('/accounts/acc-101', { parse: parseAccount });
```

## 3. Reglas de seguridad y comportamiento de `parse`

1. **Estrictamente síncrono**: tanto en `api.request/get/post`, `client.resource()` como en `client.mutation()`, si un schema o función devuelve una `Promise`/`PromiseLike`, se rechaza como `PARSE_ERROR` (adjuntando manejo interno de rechazo para evitar `unhandledRejection`).
2. **Outcome bancario seguro**: un fallo en `parse` siempre produce `HttpError` con:
    - `code: 'PARSE_ERROR'`
    - `outcome: 'succeeded'` (el servidor **sí** devolvió `2xx`; evita reintentar transferencias ya ejecutadas)
    - `retryable: false`
    - `message: 'Invalid response format'` (genérico; nunca expone `issues` ni rutas internas al usuario).
3. **Cero fuga de PII en logs**: los `issues` de Standard Schema viven en `error.cause` (`StandardSchemaValidationError`) como propiedad **no enumerable**, por lo que `JSON.stringify(error)`, `JSON.stringify(error.cause)` y `Object.keys(...)` nunca exponen valores recibidos ni nombres de campos sensibles.

## 4. Rutas seguras (`encodePath`), query params y cuerpos binarios

```ts
import { encodePath } from '@bank-http/core';

// `encodePath` codifica cada segmento y bloquea path traversal (`..` / `.`)
await api.get(encodePath`/accounts/${accountId}`);

// Query params: `undefined` y `null` se omiten automáticamente
await api.get('/movements', {
    params: { accountId: 'acc-101', type: undefined },
});

// Cuerpos binarios (`FormData`, `Blob`, `File`, `URLSearchParams`, `ArrayBuffer`, `ReadableStream`)
// se envían sin serializar a JSON:
const form = new FormData();
form.append('voucher', file);
await api.post('/vouchers', form);
```

## Siguiente paso

Revisa reintentos, carga global, caché opcional y testing en [Resiliencia, Estado y Testing](./resilience-and-state.md).
