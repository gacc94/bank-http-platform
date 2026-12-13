# @bank-http/core

Cliente HTTP en TypeScript independiente de frameworks y sin dependencias de producción.

- Para Angular 20+: [`@bank-http/angular`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-angular#readme)
- Para React 18/19: [`@bank-http/react`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-react#readme)

## Instalación

**npm**

```bash
npm install @bank-http/core
```

**pnpm**

```bash
pnpm add @bank-http/core
```

**yarn**

```bash
yarn add @bank-http/core
```

## Inicio rápido

### 1. Crear el cliente

```ts
import { createApiClient } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: 'http://localhost:3001/api',
});
```

### 2. Realizar peticiones (`GET`, `POST`, `PUT`, `DELETE`)

```ts
// GET
const { data: accounts } = await api.get<Account[]>('/accounts');

// POST
const { data: created } = await api.post<Movement>('/movements', {
    accountId: 'acc-101',
    type: 'DEBIT',
    amount: 120,
    description: 'Pago de servicios',
});

// PUT
const { data: updated } = await api.put<Account>('/accounts/acc-101', {
    alias: 'Cuenta Sueldo',
});

// DELETE
await api.delete<void>('/movements/mov-1001');
```

## Documentación completa

Consulta la **[Documentación de `@bank-http/core`](https://github.com/gacc94/bank-http-platform/tree/main/docs/frameworks/core#readme)** con guías dedicadas para:

- [Interceptores](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/core/interceptors.md)
- [Error Mappers](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/core/error-mappers.md)
- [Error Handlers y `safe()`](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/core/error-handlers.md)
- [Parseo y Standard Schema v1](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/core/parsing-and-schemas.md)
- [Resiliencia, Estado y Testing](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/core/resilience-and-state.md)

## Compatibilidad

| Requisito / Formato | Soporte                                |
| ------------------- | -------------------------------------- |
| Node.js             | `>= 20.0.0`                            |
| Navegadores         | Modernos (`ES2022`), Web Workers y SSR |
| Módulos y tipos     | ESM, CJS, `.d.ts` y `.d.cts`           |
| Dependencias        | Ninguna (`0`)                          |
