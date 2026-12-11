import { bindAbortSignalToClient, createApiClient, unwrapResponseData } from '../http/api-client';
import { HttpError, isHttpError } from '../http/errors';
import { isValidTimerMs } from '../http/transport';
import type { ApiClient, HttpClientConfig, ResourceRequest, UnwrapHttpResponse } from '../http/types';
import type { ExternalStore, Listener, ListenerErrorHandler } from '../primitives/subscribable';
import {
    deriveResourceKeyFromRequest,
    deriveResourceKeyFromUrl,
    hashResourceKey,
    isResourceRequest,
    matchesResourcePrefix,
    normalizeResourceKey,
    type NormalizedResourceKey,
    type ResourceKey,
} from './key';
import { Mutation, type MutationCallbacks } from './mutation';
import { IDLE_RESOURCE_STATE, Resource, type ResourceState } from './resource';

const DEFAULT_CACHE_GC_TIME_MS = 5 * 60_000;

interface RawResponseEnvelope {
    readonly data: unknown;
    readonly status: number;
    readonly correlationId: string;
}

interface ResourceEntry {
    readonly key: NormalizedResourceKey;
    readonly resource: Resource<unknown>;
    readonly isEnvelope: boolean;
    defaultView?: Resource<unknown>;
    readonly parsedViews?: WeakMap<(value: unknown) => unknown, Resource<unknown>>;
    gcTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Lightweight observer-side view over a shared raw `Resource<RawResponseEnvelope>`.
 *
 * Allows multiple consumers requesting the same URL with different `parse`
 * mappers (e.g. `toAccountCard` vs `toAccountDetail`) to share a single cached
 * raw network request without overwriting each other's transformed data.
 */
class ParsedResourceView<TData> implements ExternalStore<ResourceState<TData>> {
    private readonly source: Resource<RawResponseEnvelope>;
    private readonly parse?: (value: unknown) => TData;
    private lastSourceSnapshot: ResourceState<RawResponseEnvelope> | undefined;
    private cachedSnapshot: ResourceState<TData> = IDLE_RESOURCE_STATE;

    constructor(source: Resource<RawResponseEnvelope>, parse?: (value: unknown) => TData) {
        this.source = source;
        this.parse = parse;
    }

    readonly subscribe = (listener: Listener): (() => void) => this.source.subscribe(listener);

    get hasObservers(): boolean {
        return this.source.hasObservers;
    }

    readonly getSnapshot = (): ResourceState<TData> => {
        const sourceSnap = this.source.getSnapshot();
        if (sourceSnap === this.lastSourceSnapshot) {
            return this.cachedSnapshot;
        }
        this.lastSourceSnapshot = sourceSnap;

        if (sourceSnap.data === undefined) {
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: undefined,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }

        if (!this.parse) {
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: sourceSnap.data.data as TData,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }

        try {
            const parsed = this.parse(sourceSnap.data.data);
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: parsed,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        } catch (error) {
            const parseError = isHttpError(error)
                ? error
                : new HttpError({
                      code: 'PARSE_ERROR',
                      status: sourceSnap.data.status,
                      correlationId: sourceSnap.data.correlationId,
                      message:
                          error instanceof Error && error.message ? error.message : 'Failed to parse response payload',
                      retryable: false,
                      cause: error,
                  });
            this.cachedSnapshot = Object.freeze({
                status: 'error',
                data: undefined,
                error: parseError,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }
    };

    setFetcher(): void {
        // Shared declarative views delegate fetching to the underlying raw resource.
    }

    async fetch(options?: { force?: boolean }): Promise<TData | undefined> {
        const envelope = await this.source.fetch(options);
        if (envelope === undefined) {
            return undefined;
        }
        const snap = this.getSnapshot();
        return snap.status === 'error' ? undefined : snap.data;
    }

    refetch(): Promise<TData | undefined> {
        return this.fetch({ force: true });
    }

    fetchIfIdle(): Promise<TData | undefined> | undefined {
        if (this.source.getSnapshot().status === 'idle') {
            return this.fetch();
        }
        return undefined;
    }

    cancel(): void {
        this.source.cancel();
    }

    reset(): void {
        this.source.reset();
    }
}

/**
 * Options accepted by declarative `PlatformClient.resource(urlOrRequest, options)`.
 */
export interface PlatformResourceOptions<TData = unknown> {
    /**
     * Optional mapper or schema validator (e.g. a pure DTO mapper or a schema
     * `.parse` function) applied per observer over the shared raw response payload.
     * Failures are normalized to `HttpError` with `code: 'PARSE_ERROR'` preserving
     * response `status` and `correlationId`.
     *
     * Tip: when calling `PlatformClient.resource()` directly, pass a stable
     * module-level function reference so the memoized view is reused across calls
     * (framework adapters like `@bank-http/react` stabilize inline functions automatically).
     */
    readonly parse?: (value: unknown) => TData;
}

/**
 * Advanced custom fetcher for `PlatformClient.resource(key, fetcher)`.
 * Receives an `ApiClient` already bound to the resource's `AbortSignal` (so
 * cancellation works automatically without passing `{ signal }`), a stable
 * snapshot of `key`, and the raw `AbortSignal` as an optional 3rd escape hatch.
 * Returning an `HttpResponse<T>` automatically unwraps `.data`.
 */
export type PlatformResourceFetcher<TResult, TKey extends ResourceKey = ResourceKey> = (
    http: ApiClient,
    key: TKey,
    signal: AbortSignal,
) => Promise<TResult>;

export interface PlatformMutationOptions<TVars, TData> extends MutationCallbacks<TVars, TData> {
    /**
     * Route or tuple prefixes invalidated automatically after the mutation
     * succeeds (e.g. `['/movements']` refreshes both `'/movements'` and
     * `'/movements/42'` when observed).
     */
    invalidates?: readonly ResourceKey[];
}

/**
 * Declarative mutation configuration using a request builder (symmetrical with
 * `ResourceRequest`). Defaults to `method: 'POST'` when omitted.
 */
export interface PlatformRequestMutationConfig<TVars, TData> extends PlatformMutationOptions<
    TVars,
    NoInfer<UnwrapHttpResponse<TData>>
> {
    readonly request: (variables: TVars) => ResourceRequest;
    readonly parse?: (value: unknown) => TData;
    readonly mutationFn?: never;
}

/**
 * Imperative mutation configuration delegating to a custom function or
 * repository. Automatically unwraps `HttpResponse<T>` when returned directly.
 */
export interface PlatformFnMutationConfig<TVars, TResult> extends PlatformMutationOptions<
    TVars,
    NoInfer<UnwrapHttpResponse<TResult>>
> {
    readonly mutationFn: (variables: TVars, http: ApiClient) => Promise<TResult>;
    readonly request?: never;
    readonly parse?: never;
}

export type PlatformMutationConfig<TVars, TResult> =
    | PlatformRequestMutationConfig<TVars, TResult>
    | PlatformFnMutationConfig<TVars, TResult>;

export interface PlatformClientOptions {
    /**
     * Idle garbage-collection duration in milliseconds after a cached resource
     * loses its last observer (defaults to `300_000` / 5 minutes).
     * Set to `Infinity` or `0` to disable automatic eviction.
     */
    readonly gcTimeMs?: number;
    /**
     * Optional observability callback invoked when a subscriber listener throws
     * on `http.loading` (when created by `PlatformClient`), cached resources,
     * or mutations. Kept separate from HTTP `onError` telemetry.
     */
    readonly onListenerError?: ListenerErrorHandler;
}

// Branded with `Symbol.for` so `isPlatformClient()` stays safe across dual
// ESM/CJS builds or independent adapter bundles.
const PLATFORM_CLIENT_SYMBOL = Symbol.for('@bank-http/core.platform-client');

/**
 * Central orchestrator pairing an isolated `ApiClient` with an in-memory
 * `Resource` cache and `Mutation` factory.
 *
 * Never instantiated as a module-level singleton so independent microfrontends
 * or SSR requests never leak data across user sessions.
 *
 * Cache lifecycle:
 * - Declarative resources cache the raw payload once and apply each consumer's
 *   `parse` mapper independently, preventing parser collisions across views.
 * - Unobserved resources are automatically garbage-collected after `gcTimeMs`
 *   (5 minutes by default) so sensitive banking payloads do not linger in memory.
 * - `invalidate(prefix)` refetches observed entries and evicts inactive ones.
 * - `clear()` cancels all active requests, cancels GC timers, and purges memory
 *   immediately (recommended on logout or session switch).
 */
export class PlatformClient {
    readonly [PLATFORM_CLIENT_SYMBOL] = true;
    readonly http: ApiClient;
    private readonly gcTimeMs: number;
    private readonly onListenerError?: ListenerErrorHandler;
    private readonly resources = new Map<string, ResourceEntry>();

    constructor(httpOrConfig: ApiClient | HttpClientConfig = {}, options?: PlatformClientOptions) {
        if (isApiClient(httpOrConfig)) {
            this.http = httpOrConfig;
            this.gcTimeMs = options?.gcTimeMs ?? DEFAULT_CACHE_GC_TIME_MS;
            this.onListenerError = options?.onListenerError;
        } else {
            const effectiveListenerError = options?.onListenerError ?? httpOrConfig.onListenerError;
            this.http = createApiClient(
                effectiveListenerError !== httpOrConfig.onListenerError
                    ? { ...httpOrConfig, onListenerError: effectiveListenerError }
                    : httpOrConfig,
            );
            this.gcTimeMs = options?.gcTimeMs ?? httpOrConfig.cacheGcTimeMs ?? DEFAULT_CACHE_GC_TIME_MS;
            this.onListenerError = effectiveListenerError;
        }
    }

    /**
     * Declarative resource: accepts a URL string or a `ResourceRequest`
     * (`{ url, params, headers, method, credentials, ... }`) with optional
     * `parse` mapper/validator. Automatically derives a collision-free cache
     * key, shares raw fetches across distinct parsers, manages `AbortSignal`
     * cancellation, and unwraps `response.data`.
     */
    resource<TData = unknown>(
        request: string | ResourceRequest,
        options?: PlatformResourceOptions<TData>,
    ): Resource<TData>;
    /**
     * Advanced resource with a custom fetcher for composed calls or custom
     * tuple keys. Automatically binds `AbortSignal` to `http`, snapshots `key`
     * against mutations, and unwraps `HttpResponse<T>` if returned directly.
     */
    resource<TResult, TKey extends ResourceKey = ResourceKey>(
        key: TKey,
        fetcher: PlatformResourceFetcher<TResult, TKey>,
    ): Resource<UnwrapHttpResponse<TResult>>;
    resource<TData, TKey extends ResourceKey = ResourceKey>(
        keyOrRequest: TKey | ResourceRequest,
        fetcherOrOptions?: PlatformResourceFetcher<TData, TKey> | PlatformResourceOptions<TData>,
    ): Resource<TData> {
        if (typeof fetcherOrOptions === 'function') {
            if (isResourceRequest(keyOrRequest)) {
                throw new TypeError(
                    'PlatformClient.resource() does not accept a custom fetcher together with a ResourceRequest object.',
                );
            }
            const fetcher = fetcherOrOptions;
            const key = keyOrRequest;
            const normalizedKey = normalizeResourceKey(key);
            // Snapshot independently from `normalizedKey` so a fetcher mutating
            // its key argument can never corrupt the cache entry's stored key.
            const fetcherKey = (typeof key === 'string' ? key : normalizeResourceKey(key)) as TKey;
            const boundFetcher = async (signal: AbortSignal) => {
                const scopedHttp = bindAbortSignalToClient(this.http, signal);
                const result = await fetcher(scopedHttp, fetcherKey, signal);
                return unwrapResponseData(result) as TData;
            };

            const hash = hashResourceKey(normalizedKey);
            const existing = this.resources.get(hash);
            if (existing && !existing.isEnvelope) {
                const typed = existing.resource as Resource<TData>;
                typed.setFetcher(boundFetcher);
                return typed;
            }

            if (existing) {
                this.clearGcTimer(existing);
            }
            const created = new Resource<TData>(boundFetcher, this.createLifecycleHooks(hash));
            this.resources.set(hash, {
                key: normalizedKey,
                resource: created as Resource<unknown>,
                isEnvelope: false,
            });
            return created;
        }

        if (typeof keyOrRequest === 'string' || isResourceRequest(keyOrRequest)) {
            const parse = fetcherOrOptions?.parse;
            const requestDescriptor: ResourceRequest =
                typeof keyOrRequest === 'string' ? { url: keyOrRequest } : snapshotResourceRequest(keyOrRequest);

            if (requestDescriptor.url.trim().length === 0) {
                throw new TypeError(
                    'PlatformClient.resource() requires a non-empty URL string when no fetcher is provided.',
                );
            }

            const derivedKey =
                typeof keyOrRequest === 'string'
                    ? deriveResourceKeyFromUrl(requestDescriptor.url)
                    : deriveResourceKeyFromRequest(requestDescriptor);
            const normalizedKey = normalizeResourceKey(derivedKey);
            const hash = hashResourceKey(normalizedKey);

            const rawFetcher = async (signal: AbortSignal): Promise<RawResponseEnvelope> => {
                const response = await this.http.request<unknown>(
                    requestDescriptor.method ?? 'GET',
                    requestDescriptor.url,
                    {
                        params: requestDescriptor.params,
                        headers: requestDescriptor.headers,
                        body: requestDescriptor.body,
                        timeoutMs: requestDescriptor.timeoutMs,
                        deadlineMs: requestDescriptor.deadlineMs,
                        credentials: requestDescriptor.credentials,
                        retry: requestDescriptor.retry,
                        loadingKey: requestDescriptor.loadingKey,
                        trackLoading: requestDescriptor.trackLoading,
                        signal,
                    },
                );
                return {
                    data: response.data,
                    status: response.status,
                    correlationId: response.correlationId,
                };
            };

            let entry = this.resources.get(hash);
            if (!entry || !entry.isEnvelope) {
                if (entry) {
                    this.clearGcTimer(entry);
                }
                const rawResource = new Resource<RawResponseEnvelope>(rawFetcher, this.createLifecycleHooks(hash));
                entry = {
                    key: normalizedKey,
                    resource: rawResource as Resource<unknown>,
                    isEnvelope: true,
                    parsedViews: new WeakMap(),
                };
                this.resources.set(hash, entry);
            } else {
                (entry.resource as Resource<RawResponseEnvelope>).setFetcher(rawFetcher);
            }

            const rawResource = entry.resource as Resource<RawResponseEnvelope>;
            if (!parse) {
                entry.defaultView ??= new ParsedResourceView<unknown>(rawResource) as unknown as Resource<unknown>;
                return entry.defaultView as Resource<TData>;
            }

            const parserKey = parse as (value: unknown) => unknown;
            let view = entry.parsedViews?.get(parserKey);
            if (!view) {
                view = new ParsedResourceView<TData>(rawResource, parse) as unknown as Resource<unknown>;
                entry.parsedViews?.set(parserKey, view);
            }
            return view as Resource<TData>;
        }

        throw new TypeError('PlatformClient.resource() requires a fetcher function when using a tuple ResourceKey.');
    }

    /**
     * Creates a `Mutation` configured either via a declarative `request` builder
     * (defaulting to `POST`, with optional `parse` mapper) or via an imperative
     * `mutationFn` (which automatically unwraps `HttpResponse<T>` when returned).
     */
    mutation<TVars = void, TResult = unknown>(
        config: PlatformMutationConfig<TVars, TResult>,
    ): Mutation<TVars, UnwrapHttpResponse<TResult>> {
        type TData = UnwrapHttpResponse<TResult>;

        const execute =
            'request' in config && typeof config.request === 'function'
                ? async (variables: TVars): Promise<TData> => {
                      const descriptor = snapshotResourceRequest(config.request(variables));
                      const requestWithDefaultMethod: ResourceRequest = {
                          ...descriptor,
                          method: descriptor.method ?? 'POST',
                      };
                      return executeResourceRequest<TData>(
                          this.http,
                          requestWithDefaultMethod,
                          undefined,
                          config.parse as ((value: unknown) => TData) | undefined,
                      );
                  }
                : async (variables: TVars): Promise<TData> => {
                      const result = await config.mutationFn(variables, this.http);
                      return unwrapResponseData(result) as TData;
                  };

        return new Mutation<TVars, TData>(execute, {
            onSuccess: async (data, variables) => {
                if (config.invalidates && config.invalidates.length > 0) {
                    await Promise.all(config.invalidates.map((prefix) => this.invalidate(prefix)));
                }
                await config.onSuccess?.(data, variables);
            },
            onError: config.onError,
            onCallbackError: config.onCallbackError,
            onListenerError: config.onListenerError ?? this.onListenerError,
        });
    }

    /**
     * Invalidates every cached resource matching `prefix`:
     * - Observed resources refetch immediately in the background.
     * - Inactive resources are removed so the next mount fetches fresh data.
     */
    async invalidate(prefix: ResourceKey): Promise<void> {
        const normalizedPrefix = normalizeResourceKey(prefix);
        const refetchPromises: Promise<unknown>[] = [];

        for (const [hash, entry] of this.resources.entries()) {
            if (!matchesResourcePrefix(entry.key, normalizedPrefix)) {
                continue;
            }

            if (entry.resource.hasObservers) {
                // Force a fresh request rather than deduplicating onto a pre-mutation in-flight fetch.
                refetchPromises.push(entry.resource.refetch());
            } else {
                this.clearGcTimer(entry);
                entry.resource.cancel();
                this.resources.delete(hash);
            }
        }

        await Promise.all(refetchPromises);
    }

    /**
     * Cancels all in-flight requests, clears pending GC timers, and resets every
     * cached resource back to `idle` (`data: undefined`).
     *
     * Entries with no live observers are evicted from the cache map immediately;
     * entries that still have mounted observers stay registered in `idle` state
     * so subsequent `invalidate()` or `fetch()` calls never detach from mounted UI.
     */
    clear(): void {
        for (const [hash, entry] of this.resources.entries()) {
            this.clearGcTimer(entry);
            entry.resource.reset();
            if (!entry.resource.hasObservers) {
                this.resources.delete(hash);
            }
        }
    }

    private createLifecycleHooks(hash: string) {
        return {
            onListenerError: this.onListenerError,
            onObserverAttached: () => {
                const entry = this.resources.get(hash);
                if (entry) {
                    this.clearGcTimer(entry);
                }
            },
            onAllObserversDetached: () => {
                const entry = this.resources.get(hash);
                if (!entry || !isValidTimerMs(this.gcTimeMs)) {
                    return;
                }
                this.clearGcTimer(entry);
                const timer = setTimeout(() => {
                    entry.gcTimer = undefined;
                    if (!entry.resource.hasObservers && this.resources.get(hash) === entry) {
                        entry.resource.reset();
                        this.resources.delete(hash);
                    }
                }, this.gcTimeMs);
                // Prevent idle cache eviction timers from keeping Node/SSR or test workers alive.
                (timer as { unref?: () => void }).unref?.();
                entry.gcTimer = timer;
            },
        };
    }

    private clearGcTimer(entry: ResourceEntry): void {
        if (entry.gcTimer !== undefined) {
            clearTimeout(entry.gcTimer);
            entry.gcTimer = undefined;
        }
    }
}

export function createPlatformClient(
    httpOrConfig: ApiClient | HttpClientConfig = {},
    options?: PlatformClientOptions,
): PlatformClient {
    return new PlatformClient(httpOrConfig, options);
}

export function isPlatformClient(value: unknown): value is PlatformClient {
    return (
        value instanceof PlatformClient ||
        (typeof value === 'object' &&
            value !== null &&
            PLATFORM_CLIENT_SYMBOL in value &&
            (value as Record<symbol, unknown>)[PLATFORM_CLIENT_SYMBOL] === true)
    );
}

function isApiClient(value: ApiClient | HttpClientConfig): value is ApiClient {
    return (
        typeof value === 'object' &&
        value !== null &&
        'request' in value &&
        typeof value.request === 'function' &&
        'loading' in value
    );
}

function snapshotResourceRequest(request: ResourceRequest): ResourceRequest {
    return {
        ...request,
        params: request.params ? { ...request.params } : undefined,
        headers: request.headers ? { ...request.headers } : undefined,
    };
}

async function executeResourceRequest<TData>(
    http: ApiClient,
    request: ResourceRequest,
    signal: AbortSignal | undefined,
    parse?: (value: unknown) => TData,
): Promise<TData> {
    const response = await http.request<unknown>(request.method ?? 'GET', request.url, {
        params: request.params,
        headers: request.headers,
        body: request.body,
        timeoutMs: request.timeoutMs,
        deadlineMs: request.deadlineMs,
        credentials: request.credentials,
        retry: request.retry,
        loadingKey: request.loadingKey,
        trackLoading: request.trackLoading,
        signal,
    });

    if (!parse) {
        return response.data as TData;
    }

    try {
        return parse(response.data);
    } catch (error) {
        if (isHttpError(error)) {
            throw error;
        }
        throw new HttpError({
            code: 'PARSE_ERROR',
            status: response.status,
            correlationId: response.correlationId,
            message: error instanceof Error && error.message ? error.message : 'Failed to parse response payload',
            retryable: false,
            cause: error,
        });
    }
}
