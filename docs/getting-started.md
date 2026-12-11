# Ejecución y demostración local

Requisitos: **Node.js `>= 22`** (`.nvmrc`: `24`) y **pnpm `>= 12`**.

## 1. Instalar y compilar los paquetes

```bash
pnpm install
pnpm build:packages
```

> Las aplicaciones consumidoras importan los paquetes compilados (`@bank-http/angular` y `@bank-http/react`), por lo que es necesario compilar `packages/*` la primera vez.

## 2. Levantar la demo

Los tres servicios en paralelo:

```bash
pnpm exec nx run-many -t dev
```

O por separado (una terminal por servicio):

```bash
pnpm --filter @bank/mock-api dev       # http://localhost:3001/api
pnpm --filter @bank/accounts-app dev   # http://localhost:4200
pnpm --filter @bank/movements-app dev  # http://localhost:4300
```

## 3. Flujos para demostrar

| Servicio         | URL                         | Qué validar                                                                                                                               |
| ---------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Cuentas**      | `http://localhost:4200`     | Angular 22 + `@bank-http/angular`: listado de cuentas, detalle reactivo, barra de carga global y simulador de latencia/errores con retry. |
| **Movimientos**  | `http://localhost:4300`     | React 19 + `@bank-http/react`: listado, detalle, registro de movimiento (`POST`) con invalidación automática y simulador de fallos.       |
| **API simulada** | `http://localhost:3001/api` | Endpoints `/accounts`, `/movements`, `/health` y `POST /reset`; acepta `?delay=<ms>` y `?fail=<status>` para provocar carga y errores.    |

## 4. Ejecutar validaciones

```bash
pnpm test      # pruebas unitarias e integración (paquetes y apps)
pnpm test:ci   # verificación completa: typecheck, test, build, publint y attw
```
