# ADR-005: Diseño del adaptador `@bank/http-angular` (Signals, DI funcional y empaquetado ligero)

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto

Aunque `@bank/http-core` resuelve el consumo REST, los interceptores, la resiliencia, el manejo centralizado de errores y el estado observable (`Subscribable`) sin depender de ningún framework, un equipo de producto Angular no debería escribir manualmente `InjectionToken`, suscripciones imperativas ni limpieza en `DestroyRef` en cada componente.

Al diseñar `@bank/http-angular` debemos responder a cuatro necesidades concretas del ecosistema Angular moderno (v18–v22+, _standalone_ y _zoneless_):

1. **Integración nativa con DI y SSR:** una instancia aislada por aplicación/solicitud SSR, configurable en `app.config.ts` sin singletons globales.
2. **Reactividad idiomática basada en Signals:** lecturas reactivas que reaccionan automáticamente a cambios de `input()`/`signal()` (estilo `httpResource`), mutaciones seguras desde templates y señales de carga global/por ruta.
3. **Uso seguro de `inject()` en hooks asíncronos:** interceptores y manejadores globales de error en Angular suelen inyectar servicios (`AuthService`, `Router`, `ToastService`) en tiempo de ejecución.
4. **Adopción progresiva y empaquetado liviano:** compatibilidad con Angular 18+ sin forzar `NgModule`, `Zone.js` ni `RxJS`, y capacidad de coexistir con aplicaciones que ya usan otra solución de estado.

## Decisión

### 1. API 100% funcional (`provideHttpPlatform` + features `with*` + funciones `inject*`)

- **Proveedor de entorno:** `provideHttpPlatform(input?, ...features)` construido con `makeEnvironmentProviders` y `useFactory`, aceptando:
    - `HttpClientConfig` declarativo,
    - una instancia preconstruida de `PlatformClient`, o
    - una factory `() => HttpClientConfig | PlatformClient` (permite llamar `inject()` dentro de la factory).
- **Features componibles (`with*`):** `withInterceptors`, `withRetry`, `withErrorMapper`, `withErrorHandler`, `withCredentials` y `withHeaders`, siguiendo las convenciones de `provideHttpClient` / `provideRouter`.
- **Fail-fast ante configuración incompatible:** pasar features solo de construcción (`withRetry`, `withErrorMapper`, `withErrorHandler`, `withCredentials`, `withHeaders`) junto a una instancia ya creada de `PlatformClient` lanza un error explícito en lugar de ignorarlas silenciosamente; `withInterceptors` sí se registra dinámicamente en ambos casos.
- **Limpieza automática de ciclo de vida:** cuando `provideHttpPlatform` crea la instancia de `PlatformClient`, registra `DestroyRef.onDestroy(() => client.clear())` en el `EnvironmentInjector` para abortar peticiones activas y purgar caché al destruir la app o finalizar una solicitud SSR.

### 2. Preservación del contexto de inyección (`runInInjectionContext`)

Los callbacks pasados a `withInterceptors`, `withErrorMapper` y `withErrorHandler` se envuelven en `runInInjectionContext(envInjector, ...)`. Esto permite invocar `inject(...)` dentro de interceptores y manejadores globales de error incluso cuando se disparan desde eventos asíncronos o promesas, evitando errores `NG0203`.

### 3. Reactividad zoneless con `effect`, `untracked` y cancelación segura por observadores

- **`injectResource` e `injectHttpGet`:** aceptan rutas/claves estáticas o funciones reactivas que leen Signals (`() => this.id() ? \`/accounts/\${this.id()}\` : undefined`). Si la función retorna `undefined`/`null`, no se dispara petición y el recurso permanece en `idle`.
- **Prevención de ciclos y errores `NG0600`:** la lectura del origen reactivo ocurre dentro de `effect`, mientras la suscripción a `Resource`, las escrituras al Signal local y `fetchIfIdle()` se ejecutan dentro de `untracked(...)`.
- **Cancelación respetando caché compartida:** al cambiar la clave o destruirse el componente (`onCleanup`), el adaptador primero se desuscribe del `Resource` anterior y **solo llama `resource.cancel()` si `!resource.hasObservers`**. Así, desmontar un componente nunca aborta un `GET` que otro componente vivo sigue observando sobre la misma clave.
- **Derivación automática de clave con `params`:** cuando `injectHttpGet` recibe `params` sin `key` manual, deriva `[url, params]` para evitar colisiones en caché entre filtros distintos sobre la misma ruta.

### 4. Mutaciones y estados de carga sobre Signals

- **`injectMutation` + helpers REST (`injectHttpPost`, `injectHttpPut`, `injectHttpDelete`):** exponen Signals de solo lectura (`state`, `status`, `data`, `error`, `isPending`, `isSuccess`, `isError`), `mutate()` seguro para templates (sin _Unhandled Promise Rejection_), `mutateAsync()` para flujos imperativos y `reset()`, limpiando su suscripción en `DestroyRef`.
- **`injectHttpLoading(key?)` e `injectHttpLoadingState()`:** exponen `Signal<boolean>` (global, por ruta/clave fija o función reactiva de Signals) y `Signal<LoadingSnapshot>` conectados a `LoadingManager` con limpieza automática en `DestroyRef`.
- **Coexistencia (`injectApiClient` / `injectPlatformClient`):** cualquier equipo puede consumir solo el `ApiClient` estandarizado (interceptores, `HttpError`, `LoadingManager`) junto a RxJS o cualquier librería de caché existente.

### 5. Empaquetado dual ligero con `tsdown` (sin `ng-packagr`) y compatibilidad con schematics `ng add`

Debido a que `@bank/http-angular` expone únicamente funciones puras de TypeScript y tokens de DI (cero `@Component`, `@Directive` o `@Pipe` que requieran compilación parcial de templates Ivy), se empaqueta con `tsdown` (Rolldown) en formato dual ESM/CJS + `.d.ts`/`.d.cts`, declarando `@bank/http-core` en `dependencies` y `@angular/core` (`>=18.0.0`) en `peerDependencies`, validado con `publint --strict` y `attw --pack`.

Este esquema es **100% compatible con futuros schematics `ng add`**: Angular CLI exige que los schematics estén compilados en CommonJS de forma independiente, por lo que al incorporarlos basta añadir un segundo paso `tsc -p tsconfig.schematics.json` emitiendo en `dist/schematics/` con su `package.json` (`{ "type": "commonjs" }`), `collection.json` y `"schematics": "./dist/schematics/collection.json"` en `package.json`, sin cambiar el bundler de la librería.

## Alternativas descartadas

- **Envolver `HttpClient` de Angular + RxJS (`Observable`):** duplicaría el motor de transporte respecto a `@bank/http-core`, introduciría comportamientos divergentes entre Angular y React y acoplaría el contrato a RxJS.
- **Usar `NgModule.forRoot(...)`:** obsoleto frente al modelo standalone y tree-shakeable de Angular 18+.
- **Compilar con `ng-packagr`:** innecesario cuando la librería no declara componentes ni templates; `tsdown` unifica el toolchain del monorepo y reduce tiempos de build en CI.

## Consecuencias

- **Positivas:** DX idéntica a APIs nativas de Angular moderno, 100% compatible con aplicaciones _zoneless_ y SSR, cero lógica HTTP duplicada respecto a `@bank/http-core`, árbol de dependencias mínimo y pruebas deterministas con `TestBed` sobre Vitest.
- **Trade-offs:** Si en el futuro `@bank/http-angular` incorporase componentes visuales propios (p. ej. un componente `<bank-error-banner>`), esos componentes deberían vivir en un paquete UI separado compilado con `ng-packagr` para mantener `@bank/http-angular` ligero y sin compilación Ivy.
