# CASO TÉCNICO (COMPETENTE)

**Frontend Platform Engineering**

## CONTEXTO

Un banco cuenta con múltiples equipos que desarrollan aplicaciones Frontend utilizando diferentes tecnologías. Actualmente, cada equipo implementa capacidades comunes de manera independiente, generando duplicidad de esfuerzos, inconsistencias técnicas y mayores costos de mantenimiento.

Para mejorar la productividad y estandarizar las prácticas de ingeniería, el banco busca desarrollar capacidades reutilizables que puedan ser adoptadas y evolucionadas por diferentes equipos.

## OBJETIVO

Diseñar e implementar una librería Frontend reutilizable que estandarice el consumo de servicios HTTP, manejo de errores y estados de carga, demostrando buenas prácticas de arquitectura, calidad, mantenibilidad y experiencia de desarrollo.

## DESCRIPCIÓN DEL DESAFÍO

### Retos funcionales

- Construir una librería reutilizable para el consumo estandarizado de servicios REST.
- Demostrar su integración mediante dos consumidores independientes, evitando duplicar lógica.
- Implementar funcionalidades básicas de consulta y registro utilizando servicios simulados.

### Retos técnicos

- **Arquitectura:** Diseñar una solución modular, desacoplada, configurable y extensible, independiente de frameworks específicos.
- **Reutilización:** Construir una librería distribuible con operaciones HTTP (GET, POST, PUT y DELETE), respuestas tipadas y configuración de endpoints y encabezados.
- **Resiliencia:** Implementar manejo centralizado de errores y mecanismos para gestionar estados de carga.
- **Calidad:** Incorporar pruebas unitarias y de integración para los principales comportamientos.
- **Automatización:** Configurar un pipeline CI/CD que ejecute pruebas y genere el paquete distribuible.
- **Developer Experience:** Facilitar instalación, configuración y adopción mediante documentación y ejemplos de uso.
- **Evolución:** Definir una estrategia de versionamiento y compatibilidad para incorporar capacidades sin afectar a los consumidores existentes.

### Funcionalidades mínimas

| Componente                | Funcionalidades                                                           |
| ------------------------- | ------------------------------------------------------------------------- |
| Librería compartida       | Consumo REST, configuración, manejo de errores y estados de carga.        |
| Consumidor A: Cuentas     | Listar cuentas, consultar detalle y visualizar estados de carga y error.  |
| Consumidor B: Movimientos | Listar movimientos, consultar detalle y registrar un movimiento simulado. |

Los consumidores deberán utilizar la misma librería como dependencia independiente. No es necesario utilizar frameworks diferentes.

## ENTREGABLES

- Repositorio Git con la librería y los dos consumidores funcionales.
- Pruebas automatizadas y pipeline CI/CD.
- Paquete distribuible y documentación de instalación e integración.
- README con decisiones arquitectónicas, instrucciones de ejecución y estrategia de evolución.

## CONSIDERACIONES

- **Tecnologías:** TypeScript para la librería. Framework de libre elección para los consumidores.
- **Tiempo estimado:** 6 a 8 horas de desarrollo.
- **Alcance:** Se priorizará calidad técnica, reutilización y facilidad de adopción sobre complejidad visual.
- **Datos:** Se permiten servicios REST simulados (mocks) y datos ficticios; no se requiere integración bancaria real.
- **Uso de IA:** Se permite GitHub Copilot, Claude Code u otros asistentes, siempre que el candidato comprenda y sustente su implementación.
- **Sustentación:** Revisión técnica de 30 a 45 minutos para explicar decisiones de diseño, implementación y evolución.
