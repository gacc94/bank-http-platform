import { runInInjectionContext, type EnvironmentInjector } from '@angular/core';
import {
    composeErrorHandlers,
    composeErrorMappers,
    type HttpClientConfig,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpInterceptor,
    type RetryConfig,
} from '@bank-http/core';

export type HttpPlatformFeature =
    | { readonly kind: 'interceptors'; readonly interceptors: readonly HttpInterceptor[] }
    | { readonly kind: 'retry'; readonly retry: Partial<RetryConfig> }
    | { readonly kind: 'errorMapper'; readonly mappers: readonly HttpErrorMapper[] }
    | { readonly kind: 'errorHandler'; readonly handlers: readonly HttpErrorHandler[] };

/**
 * Registers one or more functional HTTP interceptors executed in registration order.
 * Each interceptor is invoked inside Angular's `EnvironmentInjector` context,
 * so synchronous `inject(...)` calls before the first `await` work without `NG0203`.
 */
export function withHttpInterceptors(interceptors: HttpInterceptor | readonly HttpInterceptor[]): HttpPlatformFeature {
    return {
        kind: 'interceptors',
        interceptors: typeof interceptors === 'function' ? [interceptors] : [...interceptors],
    };
}

/**
 * Configures or overrides default idempotent retry policy for transient network/gateway errors.
 * Merges shallowly with any `retry` options already declared on `HttpClientConfig` or earlier
 * `withHttpRetry(...)` features instead of discarding previous fields.
 */
export function withHttpRetry(retry: Partial<RetryConfig>): HttpPlatformFeature {
    return { kind: 'retry', retry: { ...retry } };
}

/**
 * Registers one or more domain error mappers that transform normalized `HttpError`
 * instances left-to-right before they reach callers (each executed inside Angular's
 * `EnvironmentInjector` so synchronous `inject(...)` works, with per-mapper error
 * isolation). Multiple `withHttpErrorMapper(...)` calls compose in registration order.
 */
export function withHttpErrorMapper(mappers: HttpErrorMapper | readonly HttpErrorMapper[]): HttpPlatformFeature {
    return {
        kind: 'errorMapper',
        mappers: typeof mappers === 'function' ? [mappers] : [...mappers],
    };
}

/**
 * Registers one or more global side-effect error observers (logging, telemetry,
 * 401/403 redirects) without altering the thrown `HttpError`. Each observer runs
 * inside Angular's `EnvironmentInjector` so synchronous `inject(...)` calls before
 * any `await` work safely; multiple handlers run concurrently via `Promise.allSettled`
 * with isolated error boundaries.
 */
export function withHttpErrorHandler(handlers: HttpErrorHandler | readonly HttpErrorHandler[]): HttpPlatformFeature {
    return {
        kind: 'errorHandler',
        handlers: typeof handlers === 'function' ? [handlers] : [...handlers],
    };
}

function bindInterceptorToInjector(interceptor: HttpInterceptor, envInjector: EnvironmentInjector): HttpInterceptor {
    return (request, next) => runInInjectionContext(envInjector, () => interceptor(request, next));
}

export function applyFeaturesToConfig(
    baseConfig: HttpClientConfig,
    features: readonly HttpPlatformFeature[],
    envInjector: EnvironmentInjector,
): HttpClientConfig {
    let retry: RetryConfig | undefined = baseConfig.retry ? { ...baseConfig.retry } : undefined;
    const interceptors: HttpInterceptor[] = (baseConfig.interceptors ?? []).map((fn) =>
        bindInterceptorToInjector(fn, envInjector),
    );
    const mappers: HttpErrorMapper[] = [];
    const handlers: HttpErrorHandler[] = [];

    if (baseConfig.errorMapper) {
        const baseMappers =
            typeof baseConfig.errorMapper === 'function' ? [baseConfig.errorMapper] : baseConfig.errorMapper;
        for (const baseMapper of baseMappers) {
            mappers.push((error) => runInInjectionContext(envInjector, () => baseMapper(error)));
        }
    }
    if (baseConfig.onError) {
        const baseHandlers = typeof baseConfig.onError === 'function' ? [baseConfig.onError] : baseConfig.onError;
        for (const baseHandler of baseHandlers) {
            handlers.push((error, context) => runInInjectionContext(envInjector, () => baseHandler(error, context)));
        }
    }

    for (const feature of features) {
        switch (feature.kind) {
            case 'interceptors': {
                for (const fn of feature.interceptors) {
                    interceptors.push(bindInterceptorToInjector(fn, envInjector));
                }
                break;
            }
            case 'retry': {
                retry = {
                    maxAttempts: retry?.maxAttempts ?? 0,
                    ...retry,
                    ...feature.retry,
                };
                break;
            }
            case 'errorMapper': {
                for (const mapper of feature.mappers) {
                    mappers.push((error) => runInInjectionContext(envInjector, () => mapper(error)));
                }
                break;
            }
            case 'errorHandler': {
                for (const handler of feature.handlers) {
                    handlers.push((error, context) =>
                        runInInjectionContext(envInjector, () => handler(error, context)),
                    );
                }
                break;
            }
        }
    }

    return {
        ...baseConfig,
        retry,
        interceptors,
        errorMapper: composeErrorMappers(mappers),
        onError: composeErrorHandlers(handlers),
    };
}
