# ADR-004: Fronteras de seguridad y hardening bancario (XSS, XSRF, sesión y credenciales)

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

En una plataforma bancaria existen múltiples vectores de ataque web (XSS, CSRF/XSRF, robo de tokens, fuga de datos entre sesiones, _prototype pollution_ y reenvío duplicado de transacciones). Para evitar tanto brechas de seguridad como acoplamiento indebido del núcleo a APIs del navegador (`document.cookie`, `localStorage`), es imprescindible definir con claridad **qué controles pertenecen a `@bank/http-core`, qué controles se conectan vía interceptores y cuáles pertenecen al framework UI o al BFF/servidor**.

## Decisión

### 1. Matriz de responsabilidades de seguridad

| Vector / Riesgo                                   | Capa responsable                                                               | Decisión en `bank-http-platform`                                                                                                                                                                                                                                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **XSS (Cross-Site Scripting)**                    | **Framework UI** + **Servidor/CDN** (`CSP`, `X-Content-Type-Options: nosniff`) | Angular y React escapan bindings por defecto (prohibido renderizar `error.message`/`error.details` con `innerHTML`). El cliente HTTP **nunca almacena ni lee tokens en `localStorage`**, reduciendo el impacto de un eventual XSS.                                                                            |
| **CSRF / XSRF**                                   | **BFF/Backend** (`SameSite`, validación de token) + **Interceptor opcional**   | `@bank/http-core` expone `credentials?: RequestCredentials` para sesiones con cookies `HttpOnly` en BFF y delega el patrón _Double-Submit Cookie_ (`XSRF-TOKEN` → `X-XSRF-TOKEN`) a un interceptor opcional del consumidor/plataforma para no acoplar `document.cookie` al core (compatible con SSR/Workers). |
| **Fuga de credenciales a terceros**               | **Interceptores de Auth / XSRF**                                               | Los interceptores reciben `request.url` normalizada y deben validar el origen permitido (`allowedOrigins` / `baseUrl`) antes de inyectar `Authorization` o `X-XSRF-TOKEN`, evitando filtrarlos cuando un consumidor llama a una URL absoluta externa.                                                         |
| **Fuga de caché entre sesiones**                  | **`@bank/http-core`**                                                          | Cero singletons globales (`PlatformClient` aislado por instancia/app) y método explícito `platformClient.clear()` que cancela peticiones activas y purga toda la caché al cerrar sesión o cambiar de usuario.                                                                                                 |
| **Prototype Pollution (`__proto__`, `toString`)** | **`@bank/http-core`**                                                          | Mapas sin prototipo (`Object.create(null)`) en `LoadingManager.byKey`, `mergeHeaders()` y snapshots de claves de caché (`cloneKeyValue`).                                                                                                                                                                     |
| **Doble cargo / Replay en mutaciones (`POST`)**   | **`@bank/http-core`** + **Backend (`Idempotency-Key`)**                        | `executeWithRetry` no reintenta `POST` por defecto (`retryOnNonIdempotent: false`) y `Mutation` aísla errores de `onSuccess` para nunca revertir a `error` ni sugerir reenviar una transacción ya registrada.                                                                                                 |
| **CORS, HSTS, WAF, Rate Limiting, AuthZ**         | **API Gateway / BFF / Backend**                                                | Controles estrictamente del lado servidor; el cliente nunca puede sustituirlos.                                                                                                                                                                                                                               |

### 2. Patrón recomendado para interceptor XSRF (Double-Submit Cookie)

Cuando el BFF bancario utiliza cookies `HttpOnly` + cookie legible `XSRF-TOKEN`, el equipo de plataforma o la app conecta un interceptor explícito con validación de origen y restricción a verbos mutantes:

```ts
import type { HttpInterceptor } from '@bank/http-core';

export function createXsrfInterceptor(options: {
    allowedOrigin: string;
    cookieName?: string;
    headerName?: string;
}): HttpInterceptor {
    const cookieName = options.cookieName ?? 'XSRF-TOKEN';
    const headerName = options.headerName ?? 'X-XSRF-TOKEN';

    return (req, next) => {
        if (req.method === 'GET' || typeof document === 'undefined') {
            return next(req);
        }

        const targetOrigin = new URL(req.url, globalThis.location?.origin).origin;
        if (targetOrigin !== options.allowedOrigin) {
            return next(req);
        }

        const match = document.cookie.split('; ').find((entry) => entry.startsWith(`${cookieName}=`));
        const token = match ? decodeURIComponent(match.slice(cookieName.length + 1)) : undefined;

        return token ? next({ ...req, headers: { ...req.headers, [headerName]: token } }) : next(req);
    };
}
```

## Alternativas descartadas

- **Leer `document.cookie` o `localStorage` directamente dentro de `FetchTransport`:** rompería la portabilidad SSR/Node/Web Workers del core y acoplaría la librería a una única estrategia de autenticación.
- **Sanitizar HTML dentro del cliente HTTP:** responsabilidad de la capa de renderizado (UI); alterar payloads JSON en tránsito puede corromper datos legítimos de negocio (descripciones, razones sociales, referencias).

## Consecuencias

- **Positivas:** Fronteras de seguridad auditables, soporte nativo para arquitecturas BFF con cookies `HttpOnly` (`credentials: 'include'`), protección estructural contra _prototype pollution_, doble envío de `POST` y fuga entre sesiones.
- **Trade-offs:** Los equipos que usen cookies `HttpOnly` con patrón Double-Submit deben registrar su interceptor XSRF en la configuración de plataforma (`provideHttpPlatform(..., withHttpInterceptors([createXsrfInterceptor(...)]))` o `createPlatformClient({ interceptors: [...] })`).
