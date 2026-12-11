# AGENTS.md

Guía breve para agentes trabajando en **bank-http-platform**.

## Referencias

- Caso técnico: `docs/Caso_Tecnico_Frontend_Platform_Engineering.md`
- Requerimientos y alcance: `docs/requirements.md`
- Arquitectura y ADRs: `docs/architecture.md`, `docs/adr/`

## Reglas de arquitectura y calidad

- **Core agnóstico**: `@bank-http/core` no debe tener dependencias runtime ni importar frameworks de UI.
- **Adaptadores por framework**: `@bank-http/angular` y `@bank-http/react` solo conectan las primitivas del core al ecosistema de cada framework.
- **Superficie pública cerrada**: las apps consumidoras importan siempre desde el entry point público del paquete, nunca rutas internas.
- **Tests unitarios (`packages/*`)**: patrón AAA con 1 `expect`/`expectTypeOf` por caso.

## Herramientas

- **Monorepo y paquetes**: `pnpm` + `Nx` (versiones en `.nvmrc` y `package.json`).
- **Formato y lint**: `oxfmt` y `oxlint` (ver `oxfmt.config.ts` y `oxlint.config.ts`).
- **Commits**: Conventional Commits validados con `commitlint` + `lefthook`.

## Verificación

```bash
pnpm format:check
pnpm lint
pnpm test:ci
```
