import { bindAbortSignalToClient, createApiClient, unwrapResponseData } from '../http/api-client';
import { HttpError, isHttpError } from '../http/errors';
import type { ApiClient, HttpClientConfig, ResourceRequest, UnwrapHttpResponse } from '../http/types';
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
import { Resource } from './resource';

interface ResourceEntry {
    readonly key: NormalizedResourceKey;
    readonly resource: Resource<unknown>;
}

/**
 * Options accepted by declarative `PlatformClient.resource(urlOrRequest, options)`.
 */
export interface PlatformResourceOptions<TData = unknown> {
    /**
     * Optional mapper or schema validator (e.g. a pure DTO mapper or a schema
     * `.parse` function) applied to the unwrapped response payload. Failures
     * are normalized to `HttpError` with `code: 'PARSE_ERROR'` preserving
     * response `status` and `correlationId`.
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

// Branded with `Symbol.for` so `isPlatformClient()` stays safe across dual
// ESM/CJS builds or independent adapter bundles.
const PLATFORM_CLIENT_SYMBOL = Symbol.for('@bank/http-core.platform-client');

/**
 * Central orchestrator pairing an isolated `ApiClient` with an in-memory
 * `Resource` cache and `Mutation` factory.
 *
 * Never instantiated as a module-level singleton so independent microfrontends
 * or SSR requests never leak data across user sessions.
 *
 * Cache lifecycle: resources remain cached until invalidated via `invalidate(prefix)`
 * (which evicts unobserved entries) or purged via `clear()` (recommended on logout,
 * session switch, or when leaving workflows with many dynamic detail keys).
 */
export class PlatformClient {
    readonly [PLATFORM_CLIENT_SYMBOL] = true;
    readonly http: ApiClient;
    private readonly resources = new Map<string, ResourceEntry>();

    constructor(httpOrConfig: ApiClient | HttpClientConfig = {}) {
        this.http = isApiClient(httpOrConfig) ? httpOrConfig : createApiClient(httpOrConfig);
    }

    /**
     * Declarative resource: accepts a URL string or a `ResourceRequest`
     * (`{ url, params, headers, method, credentials, ... }`) with optional
     * `parse` mapper/validator. Automatically derives a collision-free cache
     * key, manages `AbortSignal` cancellation, and unwraps `response.data`.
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
        let normalizedKey: NormalizedResourceKey;
        let boundFetcher: (signal: AbortSignal) => Promise<TData>;

        if (typeof fetcherOrOptions === 'function') {
            if (isResourceRequest(keyOrRequest)) {
                throw new TypeError(
                    'PlatformClient.resource() does not accept a custom fetcher together with a ResourceRequest object.',
                );
            }
            const fetcher = fetcherOrOptions;
            const key = keyOrRequest;
            normalizedKey = normalizeResourceKey(key);
            // Snapshot independently from `normalizedKey` so a fetcher mutating
            // its key argument can never corrupt the cache entry's stored key.
            const fetcherKey = (typeof key === 'string' ? key : normalizeResourceKey(key)) as TKey;
            boundFetcher = async (signal: AbortSignal) => {
                const scopedHttp = bindAbortSignalToClient(this.http, signal);
                const result = await fetcher(scopedHttp, fetcherKey, signal);
                return unwrapResponseData(result) as TData;
            };
        } else if (typeof keyOrRequest === 'string' || isResourceRequest(keyOrRequest)) {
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
            normalizedKey = normalizeResourceKey(derivedKey);

            boundFetcher = async (signal: AbortSignal) =>
                executeResourceRequest<TData>(this.http, requestDescriptor, signal, parse);
        } else {
            throw new TypeError(
                'PlatformClient.resource() requires a fetcher function when using a tuple ResourceKey.',
            );
        }

        const hash = hashResourceKey(normalizedKey);
        const existing = this.resources.get(hash);
        if (existing) {
            const typed = existing.resource as Resource<TData>;
            typed.setFetcher(boundFetcher);
            return typed;
        }

        const created = new Resource<TData>(boundFetcher);
        this.resources.set(hash, {
            key: normalizedKey,
            resource: created as Resource<unknown>,
        });
        return created;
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
                entry.resource.cancel();
                this.resources.delete(hash);
            }
        }

        await Promise.all(refetchPromises);
    }

    /**
     * Cancels all in-flight requests and purges every cached resource.
     * Essential in banking applications on user logout or session switch so
     * previous account or movement data is never retained in memory.
     */
    clear(): void {
        for (const entry of this.resources.values()) {
            entry.resource.reset();
        }
        this.resources.clear();
    }
}

export function createPlatformClient(httpOrConfig: ApiClient | HttpClientConfig = {}): PlatformClient {
    return new PlatformClient(httpOrConfig);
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
