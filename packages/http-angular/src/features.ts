import { runInInjectionContext, type EnvironmentInjector } from '@angular/core';
import {
    mergeHeaders,
    type HttpClientConfig,
    type HttpError,
    type HttpInterceptor,
    type RetryConfig,
} from '@bank/http-core';

export type HttpPlatformFeature =
    | { readonly kind: 'interceptors'; readonly interceptors: readonly HttpInterceptor[] }
    | { readonly kind: 'retry'; readonly retry: RetryConfig }
    | { readonly kind: 'errorMapper'; readonly mapper: (error: HttpError) => HttpError }
    | { readonly kind: 'errorHandler'; readonly handler: (error: HttpError) => void | Promise<void> }
    | { readonly kind: 'credentials'; readonly credentials: RequestCredentials }
    | { readonly kind: 'headers'; readonly headers: Record<string, string> };

/**
 * Registers functional HTTP interceptors executed in registration order.
 * Each interceptor runs inside the Angular `EnvironmentInjector` context,
 * allowing `inject(...)` calls inside interceptors without `NG0203`.
 */
export function withInterceptors(interceptors: readonly HttpInterceptor[]): HttpPlatformFeature {
    return { kind: 'interceptors', interceptors: [...interceptors] };
}

/** Configures default idempotent retry policy for transient network/gateway errors. */
export function withRetry(retry: RetryConfig): HttpPlatformFeature {
    return { kind: 'retry', retry };
}

/**
 * Registers a domain error mapper executed inside Angular's `EnvironmentInjector`
 * context so `inject(...)` can be used when translating `HttpError` messages.
 * Multiple mappers compose in registration order.
 */
export function withErrorMapper(mapper: (error: HttpError) => HttpError): HttpPlatformFeature {
    return { kind: 'errorMapper', mapper };
}

/**
 * Registers a global error observer (logging, telemetry, 401 redirect) executed
 * inside Angular's `EnvironmentInjector` context so `inject(...)` works safely.
 * Multiple handlers execute sequentially with isolated error boundaries.
 */
export function withErrorHandler(handler: (error: HttpError) => void | Promise<void>): HttpPlatformFeature {
    return { kind: 'errorHandler', handler };
}

/** Sets default Fetch `credentials` mode (e.g. `'include'` for BFF `HttpOnly` cookie sessions). */
export function withCredentials(credentials: RequestCredentials): HttpPlatformFeature {
    return { kind: 'credentials', credentials };
}

/** Merges default HTTP headers case-insensitively across configuration and features. */
export function withHeaders(headers: Record<string, string>): HttpPlatformFeature {
    return { kind: 'headers', headers: { ...headers } };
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
    let headers = baseConfig.headers ? mergeHeaders(baseConfig.headers) : undefined;
    let retry = baseConfig.retry;
    let credentials = baseConfig.credentials;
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
            case 'credentials': {
                credentials = feature.credentials;
                break;
            }
            case 'headers': {
                headers = mergeHeaders(headers, feature.headers);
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
        headers,
        retry,
        credentials,
        interceptors,
        errorMapper: composedErrorMapper,
        onError: composedOnError,
    };
}
