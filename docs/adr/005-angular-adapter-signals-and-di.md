# ADR-005: Diseño del adaptador `@bank-http/angular` (Signals, DI funcional y empaquetado ligero)

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

Aunque `@bank-http/core` resuelve el consumo REST, los interceptores, la resiliencia, el manejo centralizado de errores y el estado observable (`Subscribable`) sin depender de ningún framework, un equipo de producto Angular no debería escribir manualmente `InjectionToken`, suscripciones imperativas ni limpieza en `DestroyRef` en cada componente.

Al diseñar `@bank-http/angular` debemos responder a cuatro necesidades concretas del ecosistema Angular moderno (**v20+**, _standalone_ y _zoneless_):

1. **Integración nativa con DI y SSR:** una instancia aislada por aplicación/solicitud SSR, configurable en `app.config.ts` sin singletons globales.
2. **Reactividad idiomática basada en Signals:** lecturas reactivas que reaccionan automáticamente a cambios de `input()`/`signal()`, mutaciones seguras desde templates y señal global de carga.
3. **Uso seguro de `inject()` en hooks asíncronos:** interceptores y manejadores globales de error en Angular suelen inyectar servicios (`AuthService`, `Router`, `ToastService`) en tiempo de ejecución.
4. **Superficie pública minimalista y evolución controlada:** cada export de v1 es una promesa de compatibilidad SemVer; conviene exponer una API pequeña y cohesiva que además permita coexistir con librerías externas vía `injectApiClient()`.

## Decisión

### 1. Superficie pública v1 acotada y sin colisiones con `@angular/core`

`@bank-http/angular` v1 expone únicamente **10 primitivas funcionales** (más el token `HTTP_PLATFORM_CLIENT` y re-exports curados de `@bank-http/core`):

- **Configuración DI:** `provideHttpPlatform(input?, ...features)` con features exclusivamente comportamentales prefijados con `withHttp*`: `withHttpInterceptors`, `withHttpRetry`, `withHttpErrorMapper` (transforma el error) y `withHttpErrorHandler` (solo lo observa). Propiedades planas como `headers` y `credentials` viven directamente en `HttpClientConfig` para no inflar la API con features redundantes.
- **Acceso DI:** `injectPlatformClient()` e `injectApiClient()` (vía de escape para coexistir con RxJS o librerías de caché dedicadas usando únicamente la capa HTTP estandarizada).
- **Primitivas Signals:** `injectResource()` → `HttpResourceRef<TData>` (soporta forma corta `injectResource<T>(urlOrFn)` y avanzada con `fetcher`), `injectMutation()` → `HttpMutationRef<TVars, TData>` e `injectHttpLoading()` (global).
- **Convención anti-colisión con Angular (protegida por test de superficie pública):** todo símbolo público lleva el prefijo `HttpPlatform`/`Http` cuando existe un homónimo posible en `@angular/core` o `@angular/common/http`, y siempre en los features (`withHttp*`) y en los tipos de extensión (`HttpResourceRef`, `HttpResourceStatus`, `HttpResourceState`, `HttpMutationRef`, `HttpPlatformInterceptor`, `HttpPlatformResponse`). Un test unitario dedicado (`public-api.test.ts`) congela `Object.keys(api).toSorted()` para que cualquier cambio en la superficie pública quede explícito en el diff y protegido bajo SemVer.
- **Fail-fast ante configuración incompatible:** pasar features solo de construcción (`withHttpRetry`, `withHttpErrorMapper`, `withHttpErrorHandler`) junto a una instancia ya creada de `PlatformClient` lanza un error explícito en lugar de ignorarlas; `withHttpInterceptors` sí se registra y desregistra dinámicamente.
- **Ciclo de vida:** cuando `provideHttpPlatform` crea la instancia de `PlatformClient`, registra `DestroyRef.onDestroy(() => client.clear())` en el `EnvironmentInjector`.

### 2. Preservación del contexto de inyección (`runInInjectionContext`) y orden de pipeline

Los callbacks pasados a `withHttpInterceptors`, `withHttpErrorMapper` y `withHttpErrorHandler` se invocan dentro de `runInInjectionContext(envInjector, ...)`. Como `runInInjectionContext` mantiene el contexto únicamente durante la ejecución síncrona del callback, los consumidores deben llamar a `inject(...)` antes del primer `await` para evitar `NG0203`.

**Decisión de orden del pipeline (`interceptores → retry → transport`):** los interceptores se ejecutan una vez por petición lógica envolviendo al ciclo de reintentos (sin depender del orden en que se listen los `withHttp*`). El trade-off consciente en v1 es que un interceptor no se re-ejecuta automáticamente en cada intento de retry; los escenarios de _refresh token_ ante `401` se resuelven dentro del propio interceptor capturando el `401` y reenviando `next(reqActualizada)`.

### 3. Reactividad con `effect()`, `untracked()` y cancelación condicionada a `!hasObservers`

- **`injectResource`:** acepta claves estáticas o funciones reactivas de Signals; retornar `null`/`undefined` o `enabled: () => false` omite la petición sin costo.
- **Trade-off explícito (`effect()` vs `resource()` nativo de Angular):** se usa `effect()` + `untracked()` para conectar con el `Resource` compartido de `PlatformClient`, logrando **caché compartida y deduplicación entre componentes** e invalidación por prefijo (`invalidates`). El trade-off conocido es que `effect()` corre durante la detección de cambios (transición asíncrona `idle → loading`). Si se usara `resource()` nativo de Angular directamente se perdería la caché compartida entre componentes.
- **Cancelación segura:** en `onCleanup`, el adaptador se desuscribe del `Resource` anterior y **solo llama `resource.cancel()` si `!resource.hasObservers`**, evitando que un componente destruido aborte un `GET` que otro componente vivo sigue observando.
- **Alcance del server state mínimo:** cubre lectura compartida, deduplicación, cancelación e `invalidates` tras mutaciones. Quedan explícitamente fuera de v1 `staleTime`, GC por timers, reintentos a nivel de query y _optimistic updates_; equipos que requieran esas capacidades pueden usar `injectApiClient()` junto a una librería especializada.

### 4. Compatibilidad alineada a versiones probadas (`@angular/core >= 20.0.0`)

`peerDependencies` declara `"@angular/core": ">=20.0.0"` porque el adaptador utiliza el API estable de `effect()` sin `allowSignalWrites` (introducido a partir de Angular 19/20) y se verifica en CI sobre Angular 22 en modo _zoneless_.

### 5. Empaquetado dual ligero con `tsdown` y compatibilidad con schematics `ng add`

Al exponer únicamente funciones puras de TypeScript y tokens de DI (cero `@Component`, `@Directive` o `@Pipe`), se empaqueta con `tsdown` (Rolldown) en formato dual ESM/CJS + `.d.ts`/`.d.cts`, validado con `publint --strict` y `attw --pack`.

Este esquema es **100% compatible con futuros schematics `ng add`**: Angular CLI exige que los schematics se compilen en CommonJS de forma independiente, por lo que al incorporarlos basta añadir `tsc -p tsconfig.schematics.json` emitiendo en `dist/schematics/` con su `package.json` (`{ "type": "commonjs" }`) y `collection.json`, sin cambiar el bundler de la librería.

## Alternativas descartadas

- **Envolver `HttpClient` de Angular + RxJS (`Observable`):** duplicaría el motor de transporte respecto a `@bank-http/core` y acoplaría la plataforma a RxJS.
- **Exponer wrappers por verbo (`injectHttpGet`/`Post`/`Put`/`Delete`) y features redundantes (`withHeaders`/`withCredentials`) en v1:** aumentan la superficie de mantenimiento SemVer sin añadir capacidades que no existan ya en `injectResource`, `injectMutation` y `HttpClientConfig` (pueden añadirse de forma 100% aditiva en `1.x` si la adopción lo justifica).
- **Compilar con `ng-packagr`:** innecesario sin componentes ni templates Ivy.

## Consecuencias

- **Positivas:** API v1 pequeña (10 piezas), sin colisiones de tipos con `@angular/core`, 100% compatible con _zoneless_ y SSR, coexistencia limpia vía `injectApiClient()`, y cero lógica HTTP duplicada respecto a `@bank-http/core`.
- **Trade-offs:** Requiere escribir el fetcher en `injectResource`/`injectMutation` (1 línea más explícita) a cambio de menor superficie pública y mayor flexibilidad para combinar llamadas o transformar respuestas.
