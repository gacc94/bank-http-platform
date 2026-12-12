import type { ListenerErrorHandler } from '../primitives/subscribable';
import type { QueryParams, QueryParamValue } from '../utils/url';
import type { HttpError, HttpErrorHandler, HttpErrorMapper } from './errors';
import type { InterceptorManager } from './interceptors';
import type { ReadonlyLoadingState } from './loading-manager';
import type { ResponseParser, StandardSchemaV1 } from './parser';

export type { QueryParams, QueryParamValue };

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RetryConfig {
    /**
     * Maximum number of retry attempts after the initial failure.
     * For example, `maxAttempts: 2` performs at most 3 total attempts.
     */
    maxAttempts: number;
    /** Base delay in milliseconds before exponential backoff (`baseDelayMs * 2^attempt`). */
    baseDelayMs?: number;
    /**
     * Upper cap in milliseconds for any single backoff delay.
     * If a server returns a `Retry-After` header exceeding `maxDelayMs` (or the
     * remaining `deadlineMs`), retries stop immediately instead of violating the
     * server's rate-limit window.
     */
    maxDelayMs?: number;
    /**
     * Enables full jitter (`random() * cappedDelay`) on exponential backoff to
     * prevent synchronized thundering-herd retries. Defaults to `true`.
     */
    jitter?: boolean;
    /**
     * Explicit opt-in to retry non-idempotent methods such as `POST`.
     * Disabled by default to prevent duplicate banking operations (e.g. double
     * movement registration) when a request times out after reaching the server.
     * When enabled, `ApiClient` automatically attaches a cryptographically random
     * `Idempotency-Key` header reused across retry attempts if the caller did not
     * supply one.
     */
    retryOnNonIdempotent?: boolean;
    /** Custom predicate overriding the default transient-error retry check. */
    shouldRetry?: (error: HttpError, attempt: number) => boolean;
}

export interface NormalizedRequest {
    readonly method: HttpMethod;
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body?: unknown;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    /** Fetch credentials mode (`same-origin` | `include` | `omit`) for `HttpOnly` cookie / BFF sessions. */
    readonly credentials?: RequestCredentials;
    readonly correlationId: string;
}

export interface RawResponse {
    readonly status: number;
    readonly ok: boolean;
    readonly headers: Headers;
    readonly data: unknown;
}

export interface HttpResponse<TData> {
    readonly data: TData;
    readonly status: number;
    readonly headers: Headers;
    readonly durationMs: number;
    readonly correlationId: string;
}

/** Extracts `TData` when a callback returns `HttpResponse<TData>`, otherwise preserves `TResult`. */
export type UnwrapHttpResponse<TResult> = TResult extends HttpResponse<infer TData> ? TData : TResult;

/**
 * Infrastructure port abstracting the underlying HTTP engine (Ports & Adapters).
 * Decouples `ApiClient` from `fetch` so unit tests can inject a deterministic
 * `MockTransport` and teams with legacy needs (e.g. upload progress via XHR)
 * can plug a custom adapter without modifying core logic.
 *
 * Contract: implementations should throw `HttpError` with `retryable: true` for
 * transient transport failures (such as network drops or timeouts, as done by
 * `FetchTransport`). Any raw non-`HttpError` thrown by a custom transport is
 * normalized to non-retryable `UNKNOWN_ERROR` before retry evaluation.
 */
export interface HttpTransport {
    send(request: NormalizedRequest): Promise<RawResponse>;
}

export type NextFn = (request: NormalizedRequest) => Promise<HttpResponse<unknown>>;

/**
 * Onion-style HTTP middleware interceptor. A single function can mutate outgoing
 * headers before `next(req)`, inspect/measure responses after `await next(req)`,
 * or recover from errors (such as refreshing an expired token on 401).
 */
export type HttpInterceptor = (request: NormalizedRequest, next: NextFn) => Promise<HttpResponse<unknown>>;

export interface RequestOptions<TBody = unknown, TData = unknown> {
    headers?: Record<string, string>;
    params?: QueryParams;
    body?: TBody;
    /**
     * Per-attempt transport timeout in milliseconds.
     * Pass `Infinity` or `0` to disable per-attempt timeout.
     */
    timeoutMs?: number;
    /**
     * Optional total wall-clock budget in milliseconds spanning all retry attempts
     * and backoff waits. Fails with non-retryable `TIMEOUT_ERROR` when exceeded.
     * Pass `Infinity` or `0` to disable total deadline.
     */
    deadlineMs?: number;
    signal?: AbortSignal;
    /** Per-request override for Fetch `credentials` (`same-origin` | `include` | `omit`). */
    credentials?: RequestCredentials;
    /**
     * Per-request retry overrides merged shallowly over instance `config.retry`,
     * or `false` to disable retries for this call.
     */
    retry?: Partial<RetryConfig> | false;
    /**
     * Optional synchronous response validator/mapper applied to `response.data`.
     * Accepts either a Standard Schema v1 instance (Zod 3.24+ / v4, Valibot v1+,
     * ArkType v2+, Effect via `Schema.standardSchemaV1(schema)`) or a plain
     * function `(raw: unknown) => TData`. Any validation issue or thrown error
     * is normalized to non-retryable `PARSE_ERROR` with `outcome: 'succeeded'`,
     * preserving HTTP `status` and `correlationId`.
     */
    parse?: ResponseParser<TData>;
    /**
     * Optional key used by `LoadingManager` to track granular loading state.
     * Defaults to the normalized request path (e.g. `/accounts`) so consumers do
     * not have to invent manual keys for common scenarios.
     */
    loadingKey?: string;
    /** Set to `false` for silent background requests (e.g. telemetry/polling). */
    trackLoading?: boolean;
}

export interface HttpClientConfig {
    /** Base URL prepended to relative paths (e.g. `http://localhost:3001/api`). */
    baseUrl?: string;
    /**
     * Additional `http(s)` origins permitted when passing absolute URLs to requests.
     * Enforced deny-by-default on every request (matching `baseUrl`'s origin,
     * `location.origin` when no absolute `baseUrl` is configured, or entries in
     * `allowedOrigins`) to prevent credential or auth header leakage.
     */
    allowedOrigins?: readonly string[];
    /** Default headers applied to every request (overridable per call). */
    headers?: Record<string, string>;
    /** Default timeout in milliseconds per transport attempt (defaults to `10_000`). */
    timeoutMs?: number;
    /** Optional default total deadline in milliseconds across all retry attempts and backoff sleeps. */
    deadlineMs?: number;
    /**
     * Idle garbage-collection duration in milliseconds for unobserved cached
     * resources in `PlatformClient` (defaults to `300_000` / 5 minutes).
     * Set to `Infinity` or `0` to disable automatic eviction.
     */
    cacheGcTimeMs?: number;
    /** Default Fetch credentials mode (e.g. `'include'` for cross-origin BFF `HttpOnly` cookie sessions). */
    credentials?: RequestCredentials;
    /** Default retry policy for transient errors on idempotent methods. */
    retry?: RetryConfig;
    /** Custom transport adapter (defaults to `FetchTransport`). */
    transport?: HttpTransport;
    /** Initial middleware interceptors executed in registration order. */
    interceptors?: readonly HttpInterceptor[];
    /**
     * When `true`, allows extracting sanitized text messages from `5xx` server
     * responses into `error.message`. Defaults to `false` so internal backend
     * diagnostics never leak into UI messages (raw payloads remain in `error.details`).
     */
    exposeServerMessages?: boolean;
    /**
     * Hook(s) to translate normalized `HttpError` instances into domain-specific
     * banking error messages or `reason` codes before they reach consumers.
     * Accepts a single mapper or an ordered list executed left-to-right; each
     * mapper runs in an isolated boundary so a throwing mapper is skipped without
     * losing earlier mappings (and is reported via `context.mapperError` on `onError`).
     */
    errorMapper?: HttpErrorMapper | readonly HttpErrorMapper[];
    /**
     * Global side-effect observer(s) for centralized logging, telemetry, or 401
     * redirects. Accepts a single handler or a list executed concurrently via
     * `Promise.allSettled` with isolated error boundaries. Harmless cancellations
     * (pre-dispatch aborts or idempotent `GET`/`PUT`/`DELETE` aborts) are suppressed;
     * in-flight aborts of non-idempotent writes (`POST`/`PATCH`) ARE reported so
     * banking telemetry can trace abandoned mutations.
     */
    onError?: HttpErrorHandler | readonly HttpErrorHandler[];
    /**
     * Optional observability callback invoked when a reactive store listener
     * (on `LoadingManager`, `Resource`, or `Mutation`) throws an exception.
     * Kept separate from `onError` so UI observer failures never collide with
     * typed `HttpError` telemetry.
     */
    onListenerError?: ListenerErrorHandler;
    /** Optional factory for request correlation IDs (defaults to `crypto.randomUUID`). */
    correlationIdFactory?: () => string;
}

export interface ApiClient {
    request<TData, TBody = unknown>(
        method: HttpMethod,
        path: string,
        options: Omit<RequestOptions<TBody, TData>, 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    request<TData, TBody = unknown>(
        method: HttpMethod,
        path: string,
        options?: RequestOptions<TBody, TData>,
    ): Promise<HttpResponse<TData>>;
    get<TData>(
        path: string,
        options: Omit<RequestOptions<never, TData>, 'body' | 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    get<TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>): Promise<HttpResponse<TData>>;
    post<TData, TBody = unknown>(
        path: string,
        body: TBody | undefined,
        options: Omit<RequestOptions<TBody, TData>, 'body' | 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    post<TData, TBody = unknown>(
        path: string,
        body?: TBody,
        options?: Omit<RequestOptions<TBody, TData>, 'body'>,
    ): Promise<HttpResponse<TData>>;
    put<TData, TBody = unknown>(
        path: string,
        body: TBody | undefined,
        options: Omit<RequestOptions<TBody, TData>, 'body' | 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    put<TData, TBody = unknown>(
        path: string,
        body?: TBody,
        options?: Omit<RequestOptions<TBody, TData>, 'body'>,
    ): Promise<HttpResponse<TData>>;
    patch<TData, TBody = unknown>(
        path: string,
        body: TBody | undefined,
        options: Omit<RequestOptions<TBody, TData>, 'body' | 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    patch<TData, TBody = unknown>(
        path: string,
        body?: TBody,
        options?: Omit<RequestOptions<TBody, TData>, 'body'>,
    ): Promise<HttpResponse<TData>>;
    delete<TData>(
        path: string,
        options: Omit<RequestOptions<never, TData>, 'body' | 'parse'> & { parse: StandardSchemaV1<unknown, TData> },
    ): Promise<HttpResponse<TData>>;
    delete<TData>(path: string, options?: Omit<RequestOptions<never, TData>, 'body'>): Promise<HttpResponse<TData>>;
    readonly loading: ReadonlyLoadingState;
    readonly interceptors: InterceptorManager;
}
