# @bank-http/react

Adaptador de [`@bank-http/core`](https://github.com/gacc94/bank-http-platform/tree/main/packages/http-core#readme) para React 18 y 19.

## Instalación

**npm**

```bash
npm install @bank-http/react
```

**pnpm**

```bash
pnpm add @bank-http/react
```

**yarn**

```bash
yarn add @bank-http/react
```

> Requiere `react >= 18.0.0`.

## Inicio rápido

### 1. Envolver la aplicación con `<HttpPlatformProvider>`

```tsx
import { HttpPlatformProvider } from '@bank-http/react';

export function App() {
    return (
        <HttpPlatformProvider config={{ baseUrl: 'http://localhost:3001/api' }}>
            <AppRoutes />
        </HttpPlatformProvider>
    );
}
```

### 2. Usar el cliente en un componente o hook (`GET`, `POST`, `PUT`, `DELETE`)

```tsx
import { useApiClient } from '@bank-http/react';

export function useBankingApi() {
    const api = useApiClient();

    return {
        getAccounts: async (): Promise<Account[]> => {
            const { data } = await api.get<Account[]>('/accounts');
            return data;
        },

        createMovement: async (payload: CreateMovementDto): Promise<Movement> => {
            const { data } = await api.post<Movement>('/movements', payload);
            return data;
        },

        updateAlias: async (id: string, alias: string): Promise<Account> => {
            const { data } = await api.put<Account>(`/accounts/${id}`, { alias });
            return data;
        },

        deleteMovement: async (id: string): Promise<void> => {
            await api.delete<void>(`/movements/${id}`);
        },
    };
}
```

## Documentación completa

Consulta la **[Documentación de `@bank-http/react`](https://github.com/gacc94/bank-http-platform/tree/main/docs/frameworks/react#readme)** con guías dedicadas para:

- [Interceptores](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/react/interceptors.md)
- [Error Mappers](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/react/error-mappers.md)
- [Error Handlers](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/react/error-handlers.md)
- [Servicios y Parseo (Standard Schema v1)](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/react/services-and-parsing.md)
- [Hooks reactivos y Testing](https://github.com/gacc94/bank-http-platform/blob/main/docs/frameworks/react/hooks-and-testing.md)

## Compatibilidad

| Paquete / Runtime | Versión soportada |
| ----------------- | ----------------- |
| `react`           | `>= 18.0.0`       |
| `@bank-http/core` | Misma versión     |
| Node.js           | `>= 20.0.0`       |
