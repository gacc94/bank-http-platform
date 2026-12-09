# AGENTS.md

Guía breve para agentes trabajando en **bank-http-platform**.

## Contexto del proyecto

- Especificación del caso técnico: `docs/Caso_Tecnico_Frontend_Platform_Engineering.md`.
- Arquitectura y diagramas: `docs/architecture.md` (y ADRs en `docs/adr/`).
- Requerimientos y criterios de aceptación: `docs/requirements.md`.
- Objetivo: construir una librería Frontend reutilizable en TypeScript (`@bank-http/core`) con adaptadores finos (`@bank-http/angular`, `@bank-http/react`) para consumo REST (`GET`, `POST`, `PUT`, `DELETE`), manejo centralizado de errores y estados de carga, integrada en dos consumidores independientes (Cuentas y Movimientos).

## Reglas de arquitectura

- **Core 100% agnóstico de frameworks**: el núcleo HTTP nunca debe importar `@angular/*`, `react`, `react-dom` ni `vue` (validado en `oxlint.config.ts`).
- **Adaptadores delgados**: las integraciones por framework solo conectan las primitivas reactivas del core (`subscribe` / `getSnapshot`) al modelo nativo de cada tecnología (Signals + DI en Angular, `useSyncExternalStore` en React).
- **Cero duplicación en consumidores**: las apps consumidoras importan la librería como dependencia independiente del workspace, nunca por rutas relativas internas.
- **Resiliencia bancaria**: errores normalizados en un contrato tipado único y reintentos automáticos únicamente en métodos idempotentes por defecto.

## Convenciones del repositorio

- **Package manager**: `pnpm` (`pnpm@12+`, Node 24+).
- **TypeScript**: modo estricto, sin `any` explícito y con `import type` inline.
- **Formato y lint**: `oxfmt` (`tabWidth: 4`, `singleQuote: true`, `semi: true`) y `oxlint`.
- **Commits**: Conventional Commits obligatorios (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`), validados por `commitlint` + `lefthook`.

## Verificación antes de finalizar cambios

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
```
