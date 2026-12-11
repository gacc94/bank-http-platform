# ADR-003: Estrategia de versionamiento, empaquetado y evolución compatible

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

Una plataforma compartida entre múltiples equipos bancarios debe poder incorporar nuevas capacidades (nuevos interceptores, políticas de resiliencia, soporte a más frameworks) sin romper aplicaciones consumidoras en producción.

## Decisión

1. **SemVer estricto y versionado sincronizado (`fixed`):** gestionado con `nx release` (`projects: ["packages/*"]`, `projectsRelationship: "fixed"`) impulsado por **Conventional Commits** validados con `commitlint` + `lefthook`, y publicado en `npmjs.org` mediante OIDC Trusted Publishing (`release.yml`). Core y adaptadores comparten versión para eliminar matrices ambiguas de compatibilidad.
2. **Encapsulación estricta de la API pública:** cada paquete define `"exports"` explícitos y `"sideEffects": false`, validados en CI con `publint --strict` y `attw --pack`. Los módulos internos no son importables, permitiendo refactorizaciones seguras en releases `patch`/`minor`.
3. **Evolución aditiva y política de deprecación:**
    - Nuevas capacidades entran como opciones opcionales con defaults conservadores (`minor`) o funciones extensibles (ej. `provideHttpPlatform(input, ...features)`).
    - Antes de eliminar una API en un `major`, se marca con `@deprecated` en JSDoc y aviso en desarrollo durante al menos una versión `minor`, acompañada de guía de migración y pre-releases (`rc`) para equipos _early adopters_.

## Alternativas descartadas

- **Versionado independiente desde el día 1:** aumenta la carga cognitiva de soporte al obligar a los equipos a verificar qué versión de `@bank-http/angular` es compatible con qué versión de `@bank-http/core`.
- **Consumo por rutas relativas dentro del monorepo:** impide validar los contratos reales de distribución (`exports`, `.d.ts`, `peerDependencies`).

## Consecuencias

- **Positivas:** Releases reproducibles, `CHANGELOG.md` automático, contratos de paquete verificados en CI y actualización segura para los equipos del banco.
- **Trade-offs:** Un cambio en un solo adaptador incrementa la versión del grupo completo (aceptable mientras el ecosistema se mantenga en pocos paquetes).
