# ADR-004: Fronteras de seguridad y hardening bancario

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

En aplicaciones bancarias la capa HTTP convive con riesgos como SSRF/fuga de credenciales hacia orígenes externos, _path traversal_, XSS, CSRF/XSRF, fuga de caché entre sesiones, _prototype pollution_ y reenvío duplicado de transacciones. Es necesario definir qué controles residen en `@bank-http/core`, cuáles se integran mediante interceptores y cuáles corresponden al framework UI o al BFF/servidor, sin acoplar el core a APIs del navegador (`document.cookie`, `localStorage`).

## Decisión

1. **Validación de URL y política _deny-by-default_ de orígenes:** `buildRequestUrl()` resuelve todas las rutas con el parser WHATWG `URL`, bloquea _path traversal_ (`..`, `%2e%2e`, `\`) y rechaza URLs absolutas cuyo origen no pertenezca a `baseUrl`, `allowedOrigins` o al origen actual, evitando fugas de `Authorization` o cookies a terceros. Se expone `encodePath` para interpolar parámetros de ruta de forma segura.
2. **Aislamiento de sesión y estado sin prototipo:** `PlatformClient` no usa singletons globales y expone `clear()` para cancelar peticiones activas y purgar caché al cerrar sesión. Los mapas internos (`LoadingManager.byKey`, `mergeHeaders()`, snapshots de claves) usan objetos sin prototipo (`Object.create(null)`).
3. **Sanitizado de errores y protección de mutaciones:** `extractErrorMessage()` rechaza markup HTML/XML y trunca mensajes de error a 200 caracteres (conservando el payload crudo en `error.details`). Las mutaciones `POST` no se reintentan por defecto y las claves `Idempotency-Key` se generan con CSPRNG (`crypto.randomUUID` / `crypto.getRandomValues`).
4. **Frontera limpia con el navegador y el servidor:** `@bank-http/core` nunca lee ni persiste tokens en `localStorage` ni `document.cookie`. Expone `credentials?: RequestCredentials` para sesiones con cookies `HttpOnly` en BFF y delega patrones como XSRF (_Double-Submit Cookie_) a interceptores configurados por la aplicación; el escapado de renderizado (XSS) recae en Angular/React y controles como CORS, HSTS, WAF y autorización en el backend/BFF.

## Alternativas descartadas

- **Leer `document.cookie` o `localStorage` dentro de `FetchTransport`:** rompe la portabilidad SSR/Node/Web Workers del core y acopla la librería a una única estrategia de autenticación.
- **Permitir URLs absolutas a cualquier origen o sanitizar payloads JSON completos:** lo primero expone credenciales ante rutas construidas con datos externos; lo segundo puede corromper datos legítimos de negocio.

## Consecuencias

- **Positivas:** Fronteras de seguridad explícitas y auditables, protección por defecto contra fuga de orígenes, _traversal_, _prototype pollution_ y doble envío de `POST`, manteniendo el core portable en navegador y SSR.
- **Trade-offs:** Las aplicaciones que consuman dominios externos adicionales deben declararlos explícitamente en `allowedOrigins`, y las que usen XSRF por cookie deben registrar su interceptor en la configuración del cliente.
