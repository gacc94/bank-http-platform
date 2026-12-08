# Bank HTTP Platform

Monorepo de prueba técnica para **Frontend Platform Engineering**: librería reutilizable e independiente de frameworks para estandarizar el consumo de servicios REST, el manejo centralizado de errores y la gestión de estados de carga, demostrada mediante dos aplicaciones consumidoras independientes.

## Alcance del reto

| Componente                    | Responsabilidad                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Librería compartida**       | Consumo HTTP (`GET`, `POST`, `PUT`, `DELETE`), respuestas tipadas, configuración extensible, manejo centralizado de errores y estados de carga. |
| **Consumidor A: Cuentas**     | Listar cuentas, consultar detalle y visualizar estados de carga y error.                                                                        |
| **Consumidor B: Movimientos** | Listar movimientos, consultar detalle y registrar un movimiento simulado.                                                                       |

## Documentación

| Documento                                                                                                  | Contenido                                                                                |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [docs/architecture.md](./docs/architecture.md)                                                             | Arquitectura Headless Core + Thin Adapters, diagramas Mermaid y estructura de carpetas.  |
| [docs/requirements.md](./docs/requirements.md)                                                             | Requerimientos funcionales, técnicos, criterios de aceptación y alcance.                 |
| [docs/adr/](./docs/adr/)                                                                                   | Decisiones arquitectónicas (ADRs): core + adapters, transporte `fetch` y versionamiento. |
| [docs/Caso_Tecnico_Frontend_Platform_Engineering.md](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md) | Enunciado original del caso técnico.                                                     |

## Inicio rápido

Requisitos: **Node.js 22+** (probado en v24) y **pnpm 12+**.

```bash
# Instalar dependencias y sincronizar git hooks
pnpm install

# Verificar formato y lint
pnpm format:check
pnpm lint

# Typecheck y build del workspace
pnpm typecheck
pnpm build
```

## Estructura planificada

```text
bank-http-platform/
├── packages/          # @bank/http-core, @bank/http-angular, @bank/http-react
├── apps/              # Consumidores independientes (accounts-app, movements-app)
├── services/          # API REST simulada (mock-api)
├── docs/              # Arquitectura, requerimientos, ADRs y enunciado técnico
├── oxfmt.config.ts    # Formateo de código
├── oxlint.config.ts   # Linting y reglas de frontera arquitectónica
├── commitlint.config.ts
└── lefthook.yml       # Git hooks (pre-commit y commit-msg)
```

## Calidad y flujo de trabajo

| Área                    | Herramienta           | Propósito                                                                                                                |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Formateo**            | `oxfmt`               | Formato uniforme (`4` espacios, comillas simples, imports ordenados).                                                    |
| **Linting y fronteras** | `oxlint`              | Reglas estrictas de TypeScript y bloqueo de imports de frameworks dentro del core.                                       |
| **Git hooks**           | `lefthook`            | Ejecuta `oxlint --fix` y `oxfmt --write` en `pre-commit` y valida mensajes en `commit-msg`.                              |
| **Commits y versiones** | `commitlint` + SemVer | Exige Conventional Commits (`feat:`, `fix:`, `chore:`, `feat!:`) para versionamiento semántico y changelogs automáticos. |

## Scripts disponibles

| Script              | Acción                                                        |
| ------------------- | ------------------------------------------------------------- |
| `pnpm format`       | Formatea el repositorio con `oxfmt`.                          |
| `pnpm format:check` | Verifica que el formato sea válido (uso en CI).               |
| `pnpm lint`         | Ejecuta `oxlint` en todo el workspace.                        |
| `pnpm lint:fix`     | Aplica correcciones automáticas de `oxlint`.                  |
| `pnpm typecheck`    | Ejecuta verificación de tipos en los proyectos.               |
| `pnpm build`        | Compila los proyectos del workspace.                          |
| `pnpm release:dry`  | Simula el cálculo de versión SemVer y changelog sin publicar. |

> Las secciones de arquitectura detallada, guía de integración, pruebas, CI/CD y estrategia de evolución se irán completando conforme se implementen los paquetes y consumidores.
