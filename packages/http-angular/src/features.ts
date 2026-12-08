import { runInInjectionContext, type EnvironmentInjector } from '@angular/core';
import type { HttpClientConfig, HttpError, HttpInterceptor, RetryConfig } from '@bank/http-core';

export type HttpPlatformFeature =
    | { readonly kind: 'interceptors'; readonly interceptors: readonly HttpInterceptor[] }
    | { readonly kind: 'retry'; readonly retry: RetryConfig }
    | { readonly kind: 'errorMapper'; readonly mapper: (error: HttpError) => HttpError }
    | { readonly kind: 'errorHandler'; readonly handler: (error: HttpError) => void | Promise<void> };

/**
 * Registers functional HTTP interceptors executed in registration order.
 * Each interceptor is invoked inside Angular's `EnvironmentInjector` context,
 * so synchronous `inject(...)` calls before the first `await` work without `NG0203`.
 */
export function withHttpInterceptors(interceptors: readonly HttpInterceptor[]): HttpPlatformFeature {
    return { kind: 'interceptors', interceptors: [...interceptors] };
}

/** Configures default idempotent retry policy for transient network/gateway errors. */
export function withHttpRetry(retry: RetryConfig): HttpPlatformFeature {
    return { kind: 'retry', retry };
}

/**
 * Registers a domain error mapper that transforms normalized `HttpError` instances
 * before they reach callers (executed inside Angular's `EnvironmentInjector` so
 * synchronous `inject(...)` works). Multiple mappers compose in registration order.
 */
export function withHttpErrorMapper(mapper: (error: HttpError) => HttpError): HttpPlatformFeature {
    return { kind: 'errorMapper', mapper };
}

/**
 * Registers a global side-effect error observer (logging, telemetry, 401 redirect)
 * without altering the thrown `HttpError`. Invoked inside Angular's
 * `EnvironmentInjector` so synchronous `inject(...)` calls before any `await` work
 * safely; multiple handlers run sequentially with isolated error boundaries.
 */
export function withHttpErrorHandler(handler: (error: HttpError) => void | Promise<void>): HttpPlatformFeature {
    return { kind: 'errorHandler', handler };
}

export function bindInterceptorToInjector(
    interceptor: HttpInterceptor,
    envInjector: EnvironmentInjector,
): HttpInterceptor {
    return (request, next) => runInInjectionContext(envInjector, () => interceptor(request, next));
}

export function applyFeaturesToConfig(
    baseConfig: HttpClientConfig,
    features: readonly HttpPlatformFeature[],
    envInjector: EnvironmentInjector,
): HttpClientConfig {
    let retry = baseConfig.retry;
    const interceptors: HttpInterceptor[] = (baseConfig.interceptors ?? []).map((fn) =>
        bindInterceptorToInjector(fn, envInjector),
    );
    const mappers: Array<(error: HttpError) => HttpError> = [];
    const handlers: Array<(error: HttpError) => void | Promise<void>> = [];

    if (baseConfig.errorMapper) {
        const baseMapper = baseConfig.errorMapper;
        mappers.push((error) => runInInjectionContext(envInjector, () => baseMapper(error)));
    }
    if (baseConfig.onError) {
        const baseHandler = baseConfig.onError;
        handlers.push((error) => runInInjectionContext(envInjector, () => baseHandler(error)));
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
                retry = feature.retry;
                break;
            }
            case 'errorMapper': {
                const mapper = feature.mapper;
                mappers.push((error) => runInInjectionContext(envInjector, () => mapper(error)));
                break;
            }
            case 'errorHandler': {
                const handler = feature.handler;
                handlers.push((error) => runInInjectionContext(envInjector, () => handler(error)));
                break;
            }
        }
    }

    const composedErrorMapper =
        mappers.length > 0
            ? (initialError: HttpError): HttpError => {
                  let current = initialError;
                  for (const mapper of mappers) {
                      current = mapper(current);
                  }
                  return current;
              }
            : undefined;

    const composedOnError =
        handlers.length > 0
            ? async (error: HttpError): Promise<void> => {
                  for (const handler of handlers) {
                      try {
                          await handler(error);
                      } catch {
                          // Isolate individual error handlers so one broken observer
                          // cannot prevent sibling handlers from running.
                      }
                  }
              }
            : undefined;

    return {
        ...baseConfig,
        retry,
        interceptors,
        errorMapper: composedErrorMapper,
        onError: composedOnError,
    };
}
