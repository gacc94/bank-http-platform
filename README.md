# Bank HTTP Platform

![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-12-F69220?style=flat&logo=pnpm&logoColor=white)
![Angular](https://img.shields.io/badge/Angular-18%2B-DD0031?style=flat&logo=angular&logoColor=white)
![React](https://img.shields.io/badge/React-18%2B-61DAFB?style=flat&logo=react&logoColor=black)
![Vitest](https://img.shields.io/badge/Vitest-Testing-6E9F18?style=flat&logo=vitest&logoColor=white)
![Oxc](https://img.shields.io/badge/Oxc-oxlint%20%2B%20oxfmt-181717?style=flat)
![Lefthook](https://img.shields.io/badge/Lefthook-Git%20Hooks-FF1E1E?style=flat)
![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-FE5196?style=flat&logo=conventionalcommits&logoColor=white)

Prueba técnica de **Frontend Platform Engineering**: librería reutilizable e independiente de frameworks (`@bank/http-core`) con adaptadores delgados (`@bank/http-angular`, `@bank/http-react`) para estandarizar el consumo REST, el manejo centralizado de errores y los estados de carga en aplicaciones bancarias.

## Alcance

| Componente                    | Descripción                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Librería compartida**       | Núcleo agnóstico (`@bank/http-core`) + adaptadores finos (`@bank/http-angular`, `@bank/http-react`). |
| **Consumidor A: Cuentas**     | App Angular que lista cuentas, consulta detalle y muestra estados de carga y error.                  |
| **Consumidor B: Movimientos** | App React que lista movimientos, consulta detalle y registra un movimiento simulado.                 |

## Inicio rápido

Requisitos: **Node.js 22+** y **pnpm 12+**.

```bash
pnpm install
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
```

## Documentación

Toda la especificación detallada, diagramas y decisiones técnicas viven en `docs/`:

| Documento                                                                          | Qué encontrarás                                                                                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Arquitectura y estructura](./docs/architecture.md)                                | Capas, diagramas Mermaid, estructura de carpetas del monorepo, reglas de frontera y patrones aplicados. |
| [Requerimientos y criterios](./docs/requirements.md)                               | Contratos del core, adaptadores, API simulada, consumidores, pruebas, CI/CD y alcance.                  |
| [Decisiones arquitectónicas (ADRs)](./docs/adr/)                                   | Por qué Headless Core + Thin Adapters, transporte `fetch` + retry idempotente y estrategia SemVer.      |
| [Enunciado del caso técnico](./docs/Caso_Tecnico_Frontend_Platform_Engineering.md) | Especificación original del desafío.                                                                    |
