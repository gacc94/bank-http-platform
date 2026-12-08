# ADR-002: Transporte basado en `fetch` nativo y política conservadora de resiliencia

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

La librería debe ejecutarse en navegadores modernos y entornos SSR/Node con bajo peso de bundle, baja superficie de vulnerabilidades de terceros (crítico en banca) y comportamiento predecible ante fallos de red, timeouts o cancelaciones.

## Decisión

1. **Puerto `HttpTransport` + `FetchTransport` por defecto:** usar `fetch` nativo y `AbortController` sin dependencias runtime de terceros (como Axios), detrás de una interfaz mínima `send(request)` que permite inyectar `MockTransport` en tests o adaptadores alternativos (`XHR`/`Axios`) sin tocar el core.
2. **Normalización obligatoria a `HttpError`:** ningún fallo crudo (`TypeError`, `DOMException`, JSON inválido o códigos 4xx/5xx) llega sin normalizar al consumidor.
3. **Retry idempotente por defecto:** los reintentos con backoff exponencial solo aplican a errores transitorios (`NETWORK_ERROR`, `TIMEOUT_ERROR`, `429`, `502`/`503`/`504`) y **únicamente a métodos idempotentes (`GET`, `PUT`, `DELETE`)**. Las mutaciones `POST` (ej. registrar un movimiento bancario) no se reintentan automáticamente para evitar operaciones duplicadas salvo configuración explícita con clave de idempotencia.

## Alternativas descartadas

- **Envolver Axios como dependencia obligatoria:** añade peso de bundle, acopla a una librería externa de terceros y obliga a auditar actualizaciones de seguridad adicionales.
- **Retry automático en todos los verbos HTTP:** riesgo inaceptable de doble cargo o doble registro en operaciones financieras `POST`.

## Consecuencias

- **Positivas:** Core con 0 dependencias runtime, bundle reducido, cancelación nativa de _race conditions_ y pruebas unitarias deterministas sin parchear `global.fetch`.
- **Trade-offs:** No incluye eventos de progreso de subida (`XMLHttpRequest.upload`) de serie; si un equipo los necesita, puede inyectar un `XhrTransport` personalizado.
