import { createHttpStatusError, normalizeUnknownError } from './errors.js';
import { InterceptorManager, runInterceptorPipeline } from './interceptors.js';
import { LoadingManager } from './loading-manager.js';
import { executeWithRetry } from './resilience.js';
import { FetchTransport } from './transport.js';
import type {
    ApiClient,
    HttpClientConfig,
    HttpMethod,
    HttpResponse,
    NormalizedRequest,
    QueryParams,
    RequestOptions,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Normalizes a request path into a canonical leading-slash route key
 * (e.g. `accounts/` -> `/accounts`), used as the default loading and cache
 * identity so consumers do not need to repeat manual keys.
 */
export function normalizeRoutePath(path: string): string {
    if (/^https?:\/\//i.test(path)) {
        try {
            return new URL(path).pathname.replace(/\/+$/, '') || '/';
        } catch {
            return path;
        }
    }

    const [withoutQuery = ''] = path.split('?');
    const trimmed = withoutQuery.replace(/^\/+|\/+$/g, '');
    return trimmed ? `/${trimmed}` : '/';
}

export function buildRequestUrl(baseUrl: string | undefined, path: string, params?: QueryParams): string {
    const isAbsolute = /^https?:\/\//i.test(path);
    let url: string;

    if (isAbsolute || !baseUrl) {
        url = path;
    } else {
        const cleanBase = baseUrl.replace(/\/+$/, '');
        const cleanPath = path.replace(/^\/+/, '');
        url = cleanPath ? `${cleanBase}/${cleanPath}` : cleanBase;
    }

    if (!params) {
        return url;
    }

    const queryIndex = url.indexOf('?');
    const basePart = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
    const existingQuery = queryIndex >= 0 ? url.slice(queryIndex + 1) : '';
    const searchParams = new URLSearchParams(existingQuery);

    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
            // `set()` overrides duplicate keys already present in `path` instead of appending duplicates.
            searchParams.set(key, String(value));
        }
    }

    const queryString = searchParams.toString();
    return queryString ? `${basePart}?${queryString}` : basePart;
}

/**
 * Merges HTTP header maps case-insensitively (per RFC 9110): later maps replace
 * earlier entries regardless of casing (e.g. `authorization` overrides `Authorization`)
 * instead of sending duplicate headers with different capitalization.
 */
export function mergeHeaders(...sources: ReadonlyArray<Record<string, string> | undefined>): Record<string, string> {
    const entries = new Map<string, readonly [string, string]>();

    for (const source of sources) {
        if (!source) {
            continue;
        }
        for (const [name, value] of Object.entries(source)) {
            entries.set(name.toLowerCase(), [name, value]);
        }
    }

    const result: Record<string, string> = {};
    for (const [originalName, value] of entries.values()) {
        result[originalName] = value;
    }
    return result;
}

function defaultCorrelationId(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Factory creating an isolated `ApiClient` instance (never a global singleton,
 * allowing multiple microfrontends or domains to target distinct BFFs, headers,
 * and error policies on the same page).
 */
export function createApiClient(config: HttpClientConfig = {}): ApiClient {
    const transport = config.transport ?? new FetchTransport();
    const loading = new LoadingManager();
    const interceptors = new InterceptorManager(config.interceptors);
    const createCorrelationId = config.correlationIdFactory ?? defaultCorrelationId;

    async function request<TData, TBody = unknown>(
        method: HttpMethod,
        path: string,
        options: RequestOptions<TBody> = {},
    ): Promise<HttpResponse<TData>> {
        let stopLoading: (() => void) | undefined;
        let correlationId: string | undefined;
        const startedAt = performance.now();

        try {
            correlationId = createCorrelationId();
            const loadingKey = options.loadingKey ?? normalizeRoutePath(path);
            stopLoading = options.trackLoading === false ? undefined : loading.start(loadingKey);

            const initialRequest: NormalizedRequest = {
                method,
                url: buildRequestUrl(config.baseUrl, path, options.params),
                headers: mergeHeaders(
                    {
                        Accept: 'application/json',
                        'X-Correlation-Id': correlationId,
                    },
                    config.headers,
                    options.headers,
                ),
                body: options.body,
                timeoutMs: options.timeoutMs ?? config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
                signal: options.signal,
                correlationId,
            };

            const effectiveRetry = options.retry === false ? undefined : (options.retry ?? config.retry);

            const response = await runInterceptorPipeline(
                interceptors.snapshot(),
                initialRequest,
                async (finalRequest) => {
                    const raw = await executeWithRetry(
                        async () => {
                            try {
                                const result = await transport.send(finalRequest);
                                if (!result.ok) {
                                    throw createHttpStatusError(result, finalRequest.correlationId);
                                }
                                return result;
                            } catch (transportError) {
                                // Normalize raw errors from custom transports before retry
                                // evaluation so `retry.shouldRetry` always receives an HttpError.
                                throw normalizeUnknownError(transportError, finalRequest.correlationId);
                            }
                        },
                        finalRequest.method,
                        effectiveRetry,
                        finalRequest.signal,
                    );

                    return {
                        data: raw.data,
                        status: raw.status,
                        headers: raw.headers,
                        durationMs: Math.round(performance.now() - startedAt),
                        correlationId: finalRequest.correlationId,
                    };
                },
            );

            return response as HttpResponse<TData>;
        } catch (error) {
            const normalized = normalizeUnknownError(error, correlationId);
            let mapped = normalized;
            if (config.errorMapper) {
                try {
                    mapped = config.errorMapper(normalized);
                } catch {
                    // A faulty errorMapper must never escape un-normalized or bypass `onError`.
                    mapped = normalized;
                }
            }
            // Intentional cancellation (unmount, route change, or TanStack Query abort)
            // is normal control flow and must not trigger global error alerts/logging.
            if (mapped.code !== 'ABORTED_ERROR') {
                try {
                    await config.onError?.(mapped);
                } catch {
                    // A faulty error observer (logger/toast) must never mask the original HttpError.
                }
            }
            throw mapped;
        } finally {
            stopLoading?.();
        }
    }

    return {
        request,
        get: <TData>(path: string, options?: Omit<RequestOptions, 'body'>) => request<TData>('GET', path, options),
        post: <TData, TBody = unknown>(path: string, body?: TBody, options?: Omit<RequestOptions<TBody>, 'body'>) =>
            request<TData, TBody>('POST', path, { ...options, body }),
        put: <TData, TBody = unknown>(path: string, body?: TBody, options?: Omit<RequestOptions<TBody>, 'body'>) =>
            request<TData, TBody>('PUT', path, { ...options, body }),
        delete: <TData>(path: string, options?: Omit<RequestOptions, 'body'>) =>
            request<TData>('DELETE', path, options),
        loading,
        interceptors,
    };
}
