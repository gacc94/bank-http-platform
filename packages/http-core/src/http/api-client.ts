import { combineAbortSignals } from '../utils/abort';
import { tryGenerateCryptoUuid } from '../utils/crypto';
import { getHeaderCaseInsensitive, hasHeaderCaseInsensitive, mergeHeaders } from '../utils/headers';
import { isValidTimerMs } from '../utils/timers';
import { assertValidAllowedOrigins, buildRequestUrl, normalizeRoutePath, sanitizeUrlForTelemetry } from '../utils/url';
import {
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    createParseError,
    createRequestError,
    extractServerRequestId,
    finalizeError,
    HttpError,
    normalizeUnknownError,
} from './errors';
import { InterceptorManager, runInterceptorPipeline } from './interceptors';
import { LoadingManager } from './loading-manager';
import { executeResponseParser } from './parser';
import { executeWithRetry, isIdempotentMethod, withUnknownOutcomeSafety } from './resilience';
import { FetchTransport, isReadableStreamBody } from './transport';
import type {
    ApiClient,
    HttpClientConfig,
    HttpMethod,
    HttpResponse,
    NormalizedRequest,
    RawResponse,
    RequestOptions,
    RetryConfig,
} from './types';

const DEFAULT_TIMEOUT_MS = 10_000;

// Branded with `Symbol.for` so `isApiClient()` stays safe across dual ESM/CJS builds.
const API_CLIENT_SYMBOL = Symbol.for('@bank-http/core.api-client');

function defaultCorrelationId(): string {
    return tryGenerateCryptoUuid() ?? `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Generates a cryptographically strong `Idempotency-Key` for retryable non-idempotent
 * banking operations. Never falls back to weak `Math.random()` so predictable keys
 * can never cause silent transaction deduplication collisions.
 */
function generateStrictIdempotencyKey(): string {
    const uuid = tryGenerateCryptoUuid();
    if (!uuid) {
        throw new HttpError({
            code: 'REQUEST_ERROR',
            outcome: 'not_sent',
            message:
                'Web Crypto API (crypto.randomUUID / crypto.getRandomValues) is required to generate an Idempotency-Key automatically. Provide an explicit Idempotency-Key header instead.',
            retryable: false,
        });
    }
    return uuid;
}

/**
 * Factory creating an isolated `ApiClient` instance (never a global singleton,
 * allowing multiple microfrontends or domains to target distinct BFFs, headers,
 * and error policies on the same page).
 */
export function createApiClient(config: HttpClientConfig = {}): ApiClient {
    assertValidAllowedOrigins(config.allowedOrigins);
    const transport = config.transport ?? new FetchTransport();
    const loading = new LoadingManager({ onListenerError: config.onListenerError });
    const readonlyLoading = loading.asReadonly();
    const interceptors = new InterceptorManager(config.interceptors);
    const createCorrelationId = config.correlationIdFactory ?? defaultCorrelationId;
    const resolvedErrorMapper =
        typeof config.errorMapper === 'function'
            ? config.errorMapper
            : config.errorMapper
              ? composeErrorMappers(config.errorMapper)
              : undefined;
    const resolvedOnError =
        typeof config.onError === 'function'
            ? config.onError
            : config.onError
              ? composeErrorHandlers(config.onError)
              : undefined;

    async function request<TData, TBody = unknown>(
        method: HttpMethod,
        path: string,
        options: RequestOptions<TBody, TData> = {},
    ): Promise<HttpResponse<TData>> {
        let stopLoading: (() => void) | undefined;
        let correlationId: string | undefined;
        let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
        let signalCleanup: (() => void) | undefined;
        let deadlineTimedOut = false;
        let dispatched = false;
        let lastResponseStatus: number | undefined;
        let lastServerRequestId: string | undefined;
        let lastMethod = method;
        let lastUrl = path;
        let lastHeaders: Record<string, string> = {};
        const startedAt = performance.now();

        try {
            correlationId = createCorrelationId();
            const loadingKey = options.loadingKey ?? normalizeRoutePath(path);
            stopLoading = options.trackLoading === false ? undefined : loading.start(loadingKey);

            // ReadableStream bodies are single-use and cannot be replayed across retry attempts.
            const hasStreamBody = isReadableStreamBody(options.body);
            const effectiveRetry: RetryConfig | undefined =
                hasStreamBody || options.retry === false
                    ? undefined
                    : options.retry
                      ? {
                            ...config.retry,
                            ...options.retry,
                            maxAttempts: options.retry.maxAttempts ?? config.retry?.maxAttempts ?? 0,
                        }
                      : config.retry;
            const effectiveDeadlineMs = options.deadlineMs ?? config.deadlineMs;

            const mergedHeaders = mergeHeaders(
                {
                    Accept: 'application/json',
                    'X-Correlation-Id': correlationId,
                },
                config.headers,
                options.headers,
            );
            // Keep request/response/error correlationId aligned if config or per-request headers override X-Correlation-Id.
            correlationId = getHeaderCaseInsensitive(mergedHeaders, 'x-correlation-id') ?? correlationId;

            // Banking safety: when retrying a non-idempotent operation (e.g. POST/PATCH) is
            // explicitly enabled, guarantee a cryptographically unique `Idempotency-Key`
            // reused across all retry attempts of this operation (never derived from
            // `correlationIdFactory`, which callers may customize to a session/constant ID).
            if (
                !isIdempotentMethod(method) &&
                effectiveRetry &&
                effectiveRetry.maxAttempts > 0 &&
                effectiveRetry.retryOnNonIdempotent === true &&
                !hasHeaderCaseInsensitive(mergedHeaders, 'idempotency-key')
            ) {
                mergedHeaders['Idempotency-Key'] = generateStrictIdempotencyKey();
            }
            lastHeaders = mergedHeaders;

            let effectiveSignal = options.signal;
            let deadlineAt: number | undefined;
            if (isValidTimerMs(effectiveDeadlineMs)) {
                deadlineAt = Date.now() + effectiveDeadlineMs;
                const deadlineController = new AbortController();
                deadlineTimer = setTimeout(() => {
                    deadlineTimedOut = true;
                    deadlineController.abort();
                }, effectiveDeadlineMs);
                if (effectiveSignal) {
                    const combined = combineAbortSignals(effectiveSignal, deadlineController.signal);
                    effectiveSignal = combined.signal;
                    signalCleanup = combined.cleanup;
                } else {
                    effectiveSignal = deadlineController.signal;
                }
            }

            let resolvedUrl: string;
            try {
                resolvedUrl = buildRequestUrl(config.baseUrl, path, options.params, {
                    allowedOrigins: config.allowedOrigins,
                });
            } catch (cause) {
                throw createRequestError(cause, { correlationId });
            }
            lastUrl = resolvedUrl;

            const initialRequest: NormalizedRequest = {
                method,
                url: resolvedUrl,
                headers: mergedHeaders,
                body: options.body,
                timeoutMs: options.timeoutMs ?? config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
                signal: effectiveSignal,
                credentials: options.credentials ?? config.credentials,
                correlationId,
            };

            const response = await runInterceptorPipeline(
                interceptors.snapshot(),
                initialRequest,
                async (finalRequest) => {
                    // Re-validate URL if an interceptor rewrote it (`preResolved: true`
                    // avoids re-prefixing relative `baseUrl` values while still enforcing
                    // allowedOrigins, scheme, credential, traversal, and base-path guards).
                    let validatedUrl: string;
                    if (finalRequest.url === resolvedUrl) {
                        validatedUrl = finalRequest.url;
                    } else {
                        try {
                            validatedUrl = buildRequestUrl(config.baseUrl, finalRequest.url, undefined, {
                                allowedOrigins: config.allowedOrigins,
                                preResolved: true,
                            });
                        } catch (cause) {
                            throw createRequestError(cause, { correlationId: finalRequest.correlationId });
                        }
                    }
                    // Re-normalize headers case-insensitively so interceptors mutating
                    // `{ ...req.headers, Authorization: ... }` never emit duplicate casings.
                    const normalizedHeaders = mergeHeaders(finalRequest.headers);
                    lastMethod = finalRequest.method;
                    lastUrl = validatedUrl;
                    lastHeaders = normalizedHeaders;

                    const effectiveCorrelationId =
                        getHeaderCaseInsensitive(normalizedHeaders, 'x-correlation-id') ?? finalRequest.correlationId;
                    correlationId = effectiveCorrelationId;
                    const requestWithId: NormalizedRequest = {
                        ...finalRequest,
                        url: validatedUrl,
                        headers: normalizedHeaders,
                        correlationId: effectiveCorrelationId,
                    };

                    let raw: RawResponse;
                    dispatched = true;
                    lastResponseStatus = undefined;
                    lastServerRequestId = undefined;
                    try {
                        raw = await executeWithRetry(
                            async () => {
                                try {
                                    const result = await transport.send(requestWithId);
                                    if (!result.ok) {
                                        throw createHttpStatusError(result, requestWithId.correlationId, {
                                            exposeServerMessages: config.exposeServerMessages,
                                        });
                                    }
                                    return result;
                                } catch (transportError) {
                                    // Normalize raw errors from custom transports before retry
                                    // evaluation so `retry.shouldRetry` always receives an HttpError.
                                    throw normalizeUnknownError(transportError, requestWithId.correlationId, {
                                        defaultOutcome: 'unknown',
                                    });
                                }
                            },
                            requestWithId.method,
                            effectiveRetry,
                            requestWithId.signal,
                            deadlineAt,
                        );
                    } catch (attemptError) {
                        const normalizedAttempt = normalizeUnknownError(attemptError, requestWithId.correlationId, {
                            defaultOutcome: 'unknown',
                        });
                        throw withUnknownOutcomeSafety(normalizedAttempt, requestWithId.method, requestWithId.headers);
                    }

                    lastResponseStatus = raw.status;
                    lastServerRequestId = extractServerRequestId(raw.headers);

                    return {
                        data: raw.data,
                        status: raw.status,
                        headers: raw.headers,
                        durationMs: Math.round(performance.now() - startedAt),
                        correlationId: requestWithId.correlationId,
                    };
                },
            );

            if (options.parse) {
                try {
                    const parsedData = executeResponseParser(options.parse, response.data);
                    return {
                        ...response,
                        data: parsedData,
                    };
                } catch (cause) {
                    throw createParseError(cause, {
                        status: response.status,
                        outcome: 'succeeded',
                        correlationId: response.correlationId,
                        serverRequestId: extractServerRequestId(response.headers),
                    });
                }
            }

            return response as HttpResponse<TData>;
        } catch (error) {
            const {
                error: finalError,
                wasAborted,
                mapperError,
            } = finalizeError(error, {
                method: lastMethod,
                headers: lastHeaders,
                correlationId,
                deadlineTimedOut,
                deadlineMs: options.deadlineMs ?? config.deadlineMs,
                dispatched,
                responseStatus: lastResponseStatus,
                serverRequestId: lastServerRequestId,
                errorMapper: resolvedErrorMapper,
            });
            // Harmless cancellations (pre-dispatch aborts or idempotent GET/PUT/DELETE
            // cancellations on unmount/route change) are normal control flow and are
            // suppressed from global `onError`. By contrast, an in-flight abort on a
            // non-idempotent write (`POST`/`PATCH`, outcome `unknown` or `succeeded`)
            // IS forwarded to `onError` for banking telemetry and support traceability.
            // Invoked without awaiting async observers so a slow/offline remote logger
            // never blocks error propagation or leaves global loading stuck active.
            const silentAbort = wasAborted && (finalError.outcome === 'not_sent' || isIdempotentMethod(lastMethod));
            if (!silentAbort && resolvedOnError) {
                const errorContext = {
                    method: lastMethod,
                    url: sanitizeUrlForTelemetry(lastUrl),
                    durationMs: Math.round(performance.now() - startedAt),
                    ...(mapperError !== undefined ? { mapperError } : {}),
                };
                try {
                    const result = resolvedOnError(finalError, errorContext);
                    if (result && typeof (result as PromiseLike<void>).then === 'function') {
                        void Promise.resolve(result).catch(() => {
                            // Isolate async telemetry rejections without unhandled rejections.
                        });
                    }
                } catch {
                    // A faulty error observer (logger/toast) must never mask the original HttpError.
                }
            }
            throw finalError;
        } finally {
            if (deadlineTimer !== undefined) {
                clearTimeout(deadlineTimer);
            }
            signalCleanup?.();
            stopLoading?.();
        }
    }

    return {
        [API_CLIENT_SYMBOL]: true,
        request,
        get: <TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>) =>
            request<TData>('GET', path, options),
        post: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => request<TData, TBody>('POST', path, { ...options, body }),
        put: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => request<TData, TBody>('PUT', path, { ...options, body }),
        patch: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => request<TData, TBody>('PATCH', path, { ...options, body }),
        delete: <TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>) =>
            request<TData>('DELETE', path, options),
        loading: readonlyLoading,
        interceptors,
    } as ApiClient;
}

/**
 * Type guard recognizing `ApiClient` instances created by `createApiClient()` or
 * `bindAbortSignalToClient()`, with structural fallback for custom test doubles.
 */
export function isApiClient(value: unknown): value is ApiClient {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    if (API_CLIENT_SYMBOL in value && (value as Record<symbol, unknown>)[API_CLIENT_SYMBOL] === true) {
        return true;
    }
    const candidate = value as Record<string, unknown>;
    return (
        typeof candidate['request'] === 'function' &&
        typeof candidate['get'] === 'function' &&
        typeof candidate['post'] === 'function' &&
        typeof candidate['put'] === 'function' &&
        typeof candidate['delete'] === 'function' &&
        typeof candidate['loading'] === 'object' &&
        candidate['loading'] !== null
    );
}

/**
 * Type guard recognizing `HttpResponse<T>` envelopes returned by `ApiClient`
 * (including shallow clones created by interceptors such as `{ ...res, data }`).
 * Checking `headers instanceof Headers` prevents false positives on JSON DTOs.
 */
export function isHttpResponse<TData = unknown>(value: unknown): value is HttpResponse<TData> {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const record = value as Record<string, unknown>;
    return (
        'data' in record &&
        typeof record['status'] === 'number' &&
        record['headers'] instanceof Headers &&
        typeof record['durationMs'] === 'number' &&
        typeof record['correlationId'] === 'string'
    );
}

/** Unwraps `HttpResponse<T>.data` when given an `HttpResponse`, otherwise returns `value` as-is. */
export function unwrapResponseData<TResult>(
    value: TResult,
): TResult extends HttpResponse<infer TData> ? TData : TResult {
    return (isHttpResponse(value) ? value.data : value) as TResult extends HttpResponse<infer TData> ? TData : TResult;
}

/**
 * Wraps an `ApiClient` so every HTTP call automatically inherits `defaultSignal`
 * (combining it cleanly with any caller-supplied `options.signal`). Used by
 * `PlatformClient.resource()` so custom fetchers get automatic cancellation
 * without manually threading `{ signal }` into every request.
 */
export function bindAbortSignalToClient(client: ApiClient, defaultSignal: AbortSignal): ApiClient {
    const runWithSignal = async <TBody, TData, TResult>(
        options: RequestOptions<TBody, TData> | undefined,
        exec: (boundOptions: RequestOptions<TBody, TData>) => Promise<TResult>,
    ): Promise<TResult> => {
        if (!options?.signal) {
            return exec({ ...options, signal: defaultSignal });
        }
        const combined = combineAbortSignals(defaultSignal, options.signal);
        try {
            return await exec({ ...options, signal: combined.signal });
        } finally {
            combined.cleanup();
        }
    };

    return {
        [API_CLIENT_SYMBOL]: true,
        request: <TData, TBody = unknown>(method: HttpMethod, path: string, options?: RequestOptions<TBody, TData>) =>
            runWithSignal(options, (bound) => client.request<TData, TBody>(method, path, bound)),
        get: <TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>) =>
            runWithSignal(options, (bound) => client.get<TData>(path, bound)),
        post: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => runWithSignal(options, (bound) => client.post<TData, TBody>(path, body, bound)),
        put: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => runWithSignal(options, (bound) => client.put<TData, TBody>(path, body, bound)),
        patch: <TData, TBody = unknown>(
            path: string,
            body?: TBody,
            options?: Omit<RequestOptions<TBody, TData>, 'body'>,
        ) => runWithSignal(options, (bound) => client.patch<TData, TBody>(path, body, bound)),
        delete: <TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>) =>
            runWithSignal(options, (bound) => client.delete<TData>(path, bound)),
        loading: client.loading,
        interceptors: client.interceptors,
    } as ApiClient;
}
