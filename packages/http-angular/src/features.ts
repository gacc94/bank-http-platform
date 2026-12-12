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
    | { readonly kind: 'errorMapper'; readonly mapper: HttpErrorMapper }
    | { readonly kind: 'errorHandler'; readonly handler: HttpErrorHandler };

/**
 * Registers functional HTTP interceptors executed in registration order.
 * Each interceptor is invoked inside Angular's `EnvironmentInjector` context,
 * so synchronous `inject(...)` calls before the first `await` work without `NG0203`.
 */
export function withHttpInterceptors(interceptors: readonly HttpInterceptor[]): HttpPlatformFeature {
    return { kind: 'interceptors', interceptors: [...interceptors] };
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
 * Registers a domain error mapper that transforms normalized `HttpError` instances
 * before they reach callers (executed inside Angular's `EnvironmentInjector` so
 * synchronous `inject(...)` works). Multiple mappers compose in registration order.
 */
export function withHttpErrorMapper(mapper: HttpErrorMapper): HttpPlatformFeature {
    return { kind: 'errorMapper', mapper };
}

/**
 * Registers a global side-effect error observer (logging, telemetry, 401 redirect)
 * without altering the thrown `HttpError`. Invoked inside Angular's
 * `EnvironmentInjector` so synchronous `inject(...)` calls before any `await` work
 * safely; multiple handlers run concurrently with isolated error boundaries.
 */
export function withHttpErrorHandler(handler: HttpErrorHandler): HttpPlatformFeature {
    return { kind: 'errorHandler', handler };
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
                const mapper = feature.mapper;
                mappers.push((error) => runInInjectionContext(envInjector, () => mapper(error)));
                break;
            }
            case 'errorHandler': {
                const handler = feature.handler;
                handlers.push((error, context) => runInInjectionContext(envInjector, () => handler(error, context)));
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
