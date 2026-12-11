# ADR-001: Arquitectura Headless Core + Framework Adapters

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

El banco cuenta con múltiples equipos Frontend que trabajan con distintos frameworks (principalmente Angular y React). Construir una librería acoplada a un framework específico impide su adopción transversal, mientras que entregar únicamente funciones HTTP sin primitiva reactiva obliga a cada equipo a duplicar manejo de suscripciones, cancelación y estados de carga.

## Decisión

Separar la plataforma en paquetes independientes dentro del monorepo siguiendo el patrón **Headless Core + Framework Adapters**:

1. **`@bank-http/core`**: 0 dependencias de UI; concentra `ApiClient`, `HttpTransport`, interceptores, `HttpError`, `LoadingManager`, `Resource`, `Mutation` y `PlatformClient`. Expone reactividad agnóstica vía patrón **Observer Push/Pull** (`subscribe` + `getSnapshot` inmutable).
2. **`@bank-http/angular`** y **`@bank-http/react`**: adaptadores por framework que dependen de `@bank-http/core` (`dependencies`) y declaran su framework en `peerDependencies`, traduciendo las primitivas del core a Angular Signals + DI (`DestroyRef`) y React Hooks (`useSyncExternalStore`).
3. Las fronteras se validan automáticamente con `no-restricted-imports` en `oxlint.config.ts` (ejecutado en _pre-commit_ con `lefthook`).

## Alternativas descartadas

- **Librería única acoplada a Angular (`HttpClient` + RxJS):** bloquea la adopción por equipos React/Vue y fuerza dependencias pesadas.
- **Un solo paquete con _subpath exports_ (`./angular`, `./react`):** viable a pequeña escala, pero acopla las `peerDependencies` opcionales, el tarball y el ciclo de empaquetado/schematics de frameworks distintos en un mismo artefacto.

## Consecuencias

- **Positivas:** 0% lógica duplicada entre frameworks, core testeable en Node puro sin DOM, adopción idiomática en cada stack (incluyendo `ng add` en Angular) y escalabilidad natural hacia otros frameworks como Vue o Svelte.
- **Trade-offs:** Requiere coordinación de versiones entre paquetes (mitigado con `nx release` en modo `fixed`).
