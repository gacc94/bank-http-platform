# Documentación de `@bank-http/core`

`@bank-http/core` es el cliente HTTP agnóstico de frameworks y sin dependencias runtime que respalda toda la plataforma. Esta documentación está dividida por responsabilidad para que vayas directo a lo que necesitas.

> ¿Buscas solo instalación y un `GET`/`POST` mínimo? Ve al [Quick Start](../../../packages/http-core/README.md).

## Guías

| Guía                                                       | Qué cubre                                                                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [Interceptores](./interceptors.md)                         | Patrón cebolla, inmutabilidad, inyección de tokens, refresh `401` y registro dinámico.                                      |
| [Error Mappers](./error-mappers.md)                        | Taxonomía `HttpError` (`code`, `outcome`, `reason`), `problemDetailsMapper`, cadenas y diccionarios de negocio.             |
| [Error Handlers](./error-handlers.md)                      | Observadores `onError` en paralelo, telemetría sin PII, cancelaciones en escrituras y `safe()`.                             |
| [Parseo y Standard Schema v1](./parsing-and-schemas.md)    | `options.parse` con funciones puras y Standard Schema v1 (Zod, Valibot, ArkType, Effect), `encodePath` y binarios.          |
| [Resiliencia, Estado y Testing](./resilience-and-state.md) | `retry`, `Retry-After`, `Idempotency-Key`, `api.loading`, `PlatformClient` (caché/mutaciones) y `HttpTransport` en memoria. |

## Configuración completa (`HttpClientConfig`)

```ts
import { createApiClient, problemDetailsMapper } from '@bank-http/core';

export const api = createApiClient({
    baseUrl: '/api', // o 'https://bff.bank.internal/api'
    allowedOrigins: ['https://auth.bank.internal'],
    timeoutMs: 8_000,
    deadlineMs: 20_000,
    credentials: 'include',
    headers: { 'X-Channel': 'web' },
    retry: { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 5_000 },
    interceptors: [authInterceptor, timingInterceptor],
    errorMapper: [problemDetailsMapper, bankingErrorMapper],
    onError: [telemetryHandler, sessionExpiredHandler],
});
```

### Referencia de opciones

| Opción                 | Defecto             | Descripción                                                                        |
| ---------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `baseUrl`              | `undefined`         | Prefijo relativo (con reverse proxy) o URL absoluta del BFF principal.             |
| `allowedOrigins`       | `[]`                | Orígenes `http(s)` adicionales permitidos para URLs absolutas (_deny-by-default_). |
| `headers`              | `{}`                | Cabeceras por defecto aplicadas a cada petición (sobrescribibles por llamada).     |
| `timeoutMs`            | `10_000`            | Timeout por intento individual en ms (`0` o `Infinity` lo desactiva).              |
| `deadlineMs`           | `undefined`         | Presupuesto total de tiempo a través de reintentos y backoffs (no reintentable).   |
| `credentials`          | `undefined`         | Modo Fetch (`'same-origin'`, `'include'`, `'omit'`) para cookies `HttpOnly`.       |
| `retry`                | `undefined`         | Política de reintento exponencial con _full jitter_ y respeto de `Retry-After`.    |
| `interceptors`         | `[]`                | Middlewares ejecutados en orden de registro (ida) e inverso (vuelta).              |
| `errorMapper`          | `undefined`         | Función o arreglo ejecutado izquierda → derecha con aislamiento por mapper.        |
| `onError`              | `undefined`         | Observador o arreglo ejecutado en paralelo (`Promise.allSettled`) y aislado.       |
| `exposeServerMessages` | `false`             | Enmascara mensajes del backend en `5xx` para evitar fugas técnicas a la UI.        |
| `transport`            | `FetchTransport`    | Puerto `HttpTransport` intercambiable (útil en tests o adaptadores custom).        |
| `correlationIdFactory` | `crypto.randomUUID` | Generador del `X-Correlation-Id` por petición.                                     |

## Múltiples backends (`baseUrl`)

Un cliente modela **una frontera de confianza** (un origen + sus políticas de auth, retry y caché):

- **Misma autenticación y políticas**: declara el origen secundario en `allowedOrigins` y pasa su URL absoluta en la llamada.
- **Distinta autenticación o políticas**: instancia un cliente separado (`createApiClient` / `createPlatformClient`) por backend para evitar fugas de headers o caché entre orígenes.
- **Nginx / Reverse Proxy**: sirve SPA y APIs bajo el mismo dominio usando `baseUrl: '/api'` (sin CORS ni preflights).

## Siguiente paso

Empieza configurando tus middlewares en [Interceptores](./interceptors.md).
