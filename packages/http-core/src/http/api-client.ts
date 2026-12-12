import { getHeaderCaseInsensitive, hasHeaderCaseInsensitive, mergeHeaders } from '../utils/headers';
import { assertValidAllowedOrigins, buildRequestUrl, normalizeRoutePath } from '../utils/url';
import { createHttpStatusError, HttpError, isHttpError, normalizeUnknownError } from './errors';
import { InterceptorManager, runInterceptorPipeline } from './interceptors';
import { LoadingManager } from './loading-manager';
import { executeWithRetry, isIdempotentMethod } from './resilience';
import { FetchTransport, isReadableStreamBody, isValidTimerMs } from './transport';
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

/**
 * Generates a cryptographically strong UUIDv4 using Web Crypto (`randomUUID` or
 * `getRandomValues`). Returns `undefined` when no CSPRNG is available in the runtime.
 */
function tryGenerateCryptoUuid(): string | undefined {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        globalThis.crypto.getRandomValues(bytes);
        bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
        bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    return undefined;
}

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
            code: 'UNKNOWN_ERROR',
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

            const resolvedUrl = buildRequestUrl(config.baseUrl, path, options.params, {
                allowedOrigins: config.allowedOrigins,
            });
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
                    const validatedUrl =
                        finalRequest.url === resolvedUrl
                            ? finalRequest.url
                            : buildRequestUrl(config.baseUrl, finalRequest.url, undefined, {
                                  allowedOrigins: config.allowedOrigins,
                                  preResolved: true,
                              });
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
                                    throw normalizeUnknownError(transportError, requestWithId.correlationId);
                                }
                            },
                            requestWithId.method,
                            effectiveRetry,
                            requestWithId.signal,
                            deadlineAt,
                        );
                    } catch (attemptError) {
                        const normalizedAttempt = normalizeUnknownError(attemptError, requestWithId.correlationId);
                        throw withUnknownOutcomeSafety(normalizedAttempt, requestWithId.method, requestWithId.headers);
                    }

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
                    const parsedData = options.parse(response.data);
                    return {
                        ...response,
                        data: parsedData,
                    };
                } catch (cause) {
                    if (isHttpError(cause)) {
                        throw cause;
                    }
                    throw new HttpError({
                        code: 'PARSE_ERROR',
                        status: response.status,
                        message:
                            cause instanceof Error && cause.message ? cause.message : 'Failed to parse response data',
                        correlationId: response.correlationId,
                        retryable: false,
                        cause,
                    });
                }
            }

            return response as HttpResponse<TData>;
        } catch (error) {
            const rawNormalized = normalizeUnknownError(error, correlationId);
            const normalizedBase =
                deadlineTimedOut && rawNormalized.code === 'ABORTED_ERROR'
                    ? new HttpError({
                          code: 'TIMEOUT_ERROR',
                          message: `Request exceeded total deadline of ${options.deadlineMs ?? config.deadlineMs}ms`,
                          correlationId: rawNormalized.correlationId ?? correlationId,
                          retryable: false,
                          cause: rawNormalized,
                      })
                    : rawNormalized;
            const normalized = withUnknownOutcomeSafety(normalizedBase, lastMethod, lastHeaders);
            let mapped = normalized;
            if (config.errorMapper) {
                try {
                    mapped = normalizeUnknownError(config.errorMapper(normalized), correlationId);
                } catch {
                    // A faulty errorMapper must never escape un-normalized or bypass `onError`.
                    mapped = normalized;
                }
            }
            // Intentional cancellation (component unmount, route change, or explicit abort)
            // is normal control flow and must not trigger global error alerts/logging.
            // Invoked without awaiting async observers so a slow/offline remote logger
            // never blocks error propagation or leaves global loading stuck active.
            if (mapped.code !== 'ABORTED_ERROR' && config.onError) {
                const errorContext = {
                    method: lastMethod,
                    url: sanitizeUrlForTelemetry(lastUrl),
                    durationMs: Math.round(performance.now() - startedAt),
                };
                try {
                    const result = config.onError(mapped, errorContext);
                    if (result && typeof (result as PromiseLike<void>).then === 'function') {
                        void Promise.resolve(result).catch(() => {
                            // Isolate async telemetry rejections without unhandled rejections.
                        });
                    }
                } catch {
                    // A faulty error observer (logger/toast) must never mask the original HttpError.
                }
            }
            throw mapped;
        } finally {
            if (deadlineTimer !== undefined) {
                clearTimeout(deadlineTimer);
            }
            signalCleanup?.();
            stopLoading?.();
        }
    }

    return {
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
    };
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
    };
}

/**
 * Banking safety: non-idempotent requests (`POST`/`PATCH`) without an explicit
 * `Idempotency-Key` have an unknown server outcome on transport or gateway
 * failures, so `retryable` is cleared to prevent unsafe UI retry prompts.
 */
function withUnknownOutcomeSafety(error: HttpError, method: HttpMethod, headers: Record<string, string>): HttpError {
    if (!isIdempotentMethod(method) && !hasHeaderCaseInsensitive(headers, 'idempotency-key') && error.retryable) {
        return error.with({ retryable: false });
    }
    return error;
}

/**
 * Strips query strings, fragments, and embedded credentials from a request URL
 * before passing it to `onError` telemetry observers to prevent PII leakage.
 */
function sanitizeUrlForTelemetry(rawUrl: string): string {
    try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname}`;
    } catch {
        const withoutFragment = rawUrl.split('#')[0] ?? rawUrl;
        return withoutFragment.split('?')[0] ?? withoutFragment;
    }
}

interface CombinedAbortSignal {
    readonly signal: AbortSignal;
    readonly cleanup: () => void;
}

const NOOP_CLEANUP = (): void => {};

function combineAbortSignals(primary: AbortSignal, secondary: AbortSignal): CombinedAbortSignal {
    if (primary === secondary) {
        return { signal: primary, cleanup: NOOP_CLEANUP };
    }
    if (typeof AbortSignal.any === 'function') {
        return { signal: AbortSignal.any([primary, secondary]), cleanup: NOOP_CLEANUP };
    }

    const controller = new AbortController();
    if (primary.aborted) {
        controller.abort(primary.reason);
        return { signal: controller.signal, cleanup: NOOP_CLEANUP };
    }
    if (secondary.aborted) {
        controller.abort(secondary.reason);
        return { signal: controller.signal, cleanup: NOOP_CLEANUP };
    }

    const cleanup = () => {
        primary.removeEventListener('abort', onPrimaryAbort);
        secondary.removeEventListener('abort', onSecondaryAbort);
    };
    const onPrimaryAbort = () => {
        cleanup();
        controller.abort(primary.reason);
    };
    const onSecondaryAbort = () => {
        cleanup();
        controller.abort(secondary.reason);
    };

    primary.addEventListener('abort', onPrimaryAbort, { once: true });
    secondary.addEventListener('abort', onSecondaryAbort, { once: true });
    return { signal: controller.signal, cleanup };
}
