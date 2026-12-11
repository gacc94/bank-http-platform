# Requerimientos y Alcance del Caso Técnico

Especificación de requerimientos funcionales, no funcionales y entregables derivada directamente de [Caso_Tecnico_Frontend_Platform_Engineering.md](./Caso_Tecnico_Frontend_Platform_Engineering.md).

> Las decisiones de diseño interno, estructura del monorepo y detalle de los adaptadores se documentan en [architecture.md](./architecture.md) y en los [ADRs](./adr/).

---

## 1. Requerimientos funcionales (RF)

| ID        | Capacidad                  | Qué solicita el reto                                                                                      | Criterio de aceptación                                                                                                                                                  |
| --------- | -------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RF-01** | Consumo REST tipado        | Librería reutilizable con operaciones `GET`, `POST`, `PUT` y `DELETE`, respuestas tipadas y configuración | Permite configurar `baseUrl`, encabezados y parámetros por instancia o por petición, y devuelve respuestas fuertemente tipadas con trazabilidad (`correlationId`).      |
| **RF-02** | Manejo centralizado error  | Estandarizar el manejo de fallos HTTP y de red en todos los consumidores                                  | Todo fallo (red, timeout, cancelación, `4xx`, `5xx`, parseo) se normaliza bajo un único contrato de error con soporte para mapeo de mensajes y observadores globales.   |
| **RF-03** | Estados de carga           | Mecanismo estándar para gestionar y reflejar estados de carga en la interfaz                              | Expone estado de carga reactivo ante peticiones concurrentes (indicador global y/o por operación) y permite excluir peticiones silenciosas cuando corresponda.          |
| **RF-04** | Consumidor A — Cuentas     | Listar cuentas, consultar detalle y visualizar estados de carga y error                                   | Aplicación independiente que consume la librería compartida sin duplicar lógica HTTP; muestra listado, detalle de cuenta, estados de carga y manejo/reintento de error. |
| **RF-05** | Consumidor B — Movimientos | Listar movimientos, consultar detalle y registrar un movimiento simulado                                  | Aplicación independiente que consume la misma librería; permite listar movimientos, ver detalle, registrar un nuevo movimiento con validación y visualizar carga/error. |
| **RF-06** | Servicios REST simulados   | Servicios mock y datos ficticios para respaldar ambos consumidores                                        | API REST simulada con endpoints de cuentas y movimientos (`GET`, `POST`, `PUT`, `DELETE`) y soporte para simular latencia y errores HTTP.                               |

---

## 2. Requerimientos no funcionales (RNF)

| ID         | Dimensión            | Requerimiento del caso                                                                          | Criterio de verificación                                                                                                                  |
| ---------- | -------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **RNF-01** | Arquitectura         | Solución modular, desacoplada, configurable, extensible e independiente de frameworks           | El núcleo HTTP (`@bank-http/core`) no tiene dependencias de frameworks ni de UI, soporta interceptores y transporte intercambiable.       |
| **RNF-02** | Reutilización        | Ambos consumidores integran la librería como dependencia independiente sin duplicar lógica HTTP | `apps/accounts-app` y `apps/movements-app` consumen los paquetes compilados por su punto de entrada público sin acceder a código interno. |
| **RNF-03** | Calidad y pruebas    | Incorporar pruebas unitarias y de integración para los principales comportamientos              | Suite automatizada de pruebas unitarias (transporte en memoria) e integración (MSW) cubriendo CRUD, errores, resiliencia y consumidores.  |
| **RNF-04** | Automatización CI/CD | Pipeline que ejecute pruebas y genere el paquete distribuible                                   | Workflows de GitHub Actions que ejecutan `typecheck`, pruebas, compilación, validación de empaquetado (`publint`/`attw`) y publicación.   |
| **RNF-05** | Developer Experience | Facilitar instalación, configuración y adopción mediante documentación y ejemplos               | Paquetes instalables con Quick Start directo, ejemplos mínimos y documentación técnica clara para adopción rápida.                        |
| **RNF-06** | Evolución            | Estrategia de versionamiento y compatibilidad para evolucionar sin romper consumidores          | SemVer con Conventional Commits, superficie pública encapsulada vía `"exports"` y política de deprecación documentada en ADRs.            |

---

## 3. Trazabilidad con los entregables del caso

| Entregable solicitado                                             | Evidencia en el repositorio                                                                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Repositorio Git con la librería y dos consumidores funcionales    | `packages/http-core`, `packages/http-angular`, `packages/http-react`, `apps/accounts-app`, `apps/movements-app`, `apps/mock-api`. |
| Pruebas automatizadas y pipeline CI/CD                            | Pruebas unitarias e integración en `packages/*` y `apps/*` + workflows en `.github/workflows/`.                                   |
| Paquete distribuible y documentación de instalación e integración | Paquetes publicados en npm (`@bank-http/core`, `@bank-http/angular`, `@bank-http/react`) y guías Quick Start en cada `README.md`. |
| README con decisiones arquitectónicas, ejecución y evolución      | [README.md](../README.md), [getting-started.md](./getting-started.md), [architecture.md](./architecture.md) y [ADRs](./adr/).     |

---

## 4. Capacidades adicionales fuera del mínimo exigido (iniciativa propia)

Para demostrar un estándar de **Frontend Platform Engineering** en contexto bancario, se incorporaron capacidades complementarias que no alteran ni condicionan el cumplimiento del alcance base:

- **Adaptadores en dos frameworks distintos**: `@bank-http/angular` (Signals + DI) y `@bank-http/react` (Context + `useSyncExternalStore`) sobre el mismo núcleo agnóstico.
- **Schematic `ng add @bank-http/angular`**: instalación y registro inicial automático del provider mediante Angular CLI.
- **Endurecimiento de resiliencia y seguridad bancaria**: reintentos idempotentes con _full jitter_, soporte de `Retry-After`, `deadlineMs`, `Idempotency-Key` CSPRNG, validación WHATWG de URLs/orígenes, `encodePath` y sanitización de errores.
- **Capa reactiva opcional**: primitivas de caché con deduplicación, cancelación, invalidación y recolección automática (`cacheGcTimeMs`), sin obligar a usarla si el consumidor prefiere solo el cliente HTTP base.
- **Publicación automatizada en npmjs con OIDC y Provenance**: pipeline keyless con firma Sigstore en [.github/workflows/release.yml](../.github/workflows/release.yml).
- **Arquitectura hexagonal en los consumidores**: puertos de dominio, casos de uso y repositorios HTTP desacoplados con validación `parse` en frontera.

---

## 5. Fuera de alcance

Quedan explícitamente fuera del alcance de esta prueba técnica:

- Integración con servicios bancarios reales o flujos productivos de autenticación/OAuth2.
- Persistencia de caché en disco/`localStorage`, soporte offline o sincronización multi-pestaña.
- _Optimistic updates_ y paginación infinita.
