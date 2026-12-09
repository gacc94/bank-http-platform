import { assertInInjectionContext, inject, InjectionToken, type Injector } from '@angular/core';
import type { ApiClient, PlatformClient } from '@bank-http/core';

/**
 * Angular DI token holding the scoped `PlatformClient` instance configured via
 * `provideHttpPlatform(...)`. Never backed by a global singleton so independent
 * applications and SSR requests stay isolated.
 */
export const HTTP_PLATFORM_CLIENT = new InjectionToken<PlatformClient>('HTTP_PLATFORM_CLIENT');

const MISSING_PROVIDER_MESSAGE =
    'No PlatformClient found in Angular DI. Add provideHttpPlatform(...) to your application providers.';

/**
 * Resolves the active `PlatformClient` from Angular DI (or an explicit `Injector`),
 * useful for logout hygiene (`client.clear()`), manual invalidation, or route guards.
 */
export function injectPlatformClient(options?: { injector?: Injector }): PlatformClient {
    const client = resolveFromInjector(HTTP_PLATFORM_CLIENT, injectPlatformClient, options?.injector);
    if (!client) {
        throw new Error(MISSING_PROVIDER_MESSAGE);
    }
    return client;
}

/**
 * Resolves the underlying framework-agnostic `ApiClient` from Angular DI.
 * Allows teams using RxJS or an existing cache library to adopt standardized
 * banking transport, interceptors, `HttpError` normalization, and loading tracking
 * incrementally without migrating their entire state layer.
 */
export function injectApiClient(options?: { injector?: Injector }): ApiClient {
    return injectPlatformClient(options).http;
}

export function resolveFromInjector<T>(
    token: InjectionToken<T> | (abstract new (...args: never[]) => T),
    assertFn: (...args: never[]) => unknown,
    injector?: Injector,
): T | null {
    if (injector) {
        return injector.get(token, null);
    }
    assertInInjectionContext(assertFn);
    return inject(token, { optional: true });
}
