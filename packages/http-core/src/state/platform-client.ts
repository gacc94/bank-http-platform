import { createApiClient } from '../http/api-client';
import type { ApiClient, HttpClientConfig } from '../http/types';
import {
    deriveResourceKeyFromUrl,
    hashResourceKey,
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

export type PlatformResourceFetcher<TData, TKey extends ResourceKey = ResourceKey> = (
    http: ApiClient,
    signal: AbortSignal,
    key: TKey,
) => Promise<TData>;

export interface PlatformMutationOptions<TVars, TData> extends MutationCallbacks<TVars, TData> {
    /**
     * Route or tuple prefixes invalidated automatically after the mutation
     * succeeds (e.g. `['/movements']` refreshes both `'/movements'` and
     * `'/movements/42'` when observed).
     */
    invalidates?: readonly ResourceKey[];
}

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
     * Shorthand `GET` resource: derives a collision-free cache key from `url`
     * (preserving query parameters and origin while keeping the path as prefix
     * segment `0`) and unwraps `response.data`.
     */
    resource<TData>(url: string): Resource<TData>;
    /**
     * Retrieves or creates the shared `Resource` for a given route or tuple key
     * with a custom fetcher. Passes a stable, isolated snapshot of `key` as the
     * 3rd argument so the cache key remains the single source of truth even if
     * caller-owned filter objects mutate later.
     */
    resource<TData, TKey extends ResourceKey = ResourceKey>(
        key: TKey,
        fetcher: PlatformResourceFetcher<TData, TKey>,
    ): Resource<TData>;
    resource<TData, TKey extends ResourceKey = ResourceKey>(
        key: TKey,
        fetcher?: PlatformResourceFetcher<TData, TKey>,
    ): Resource<TData> {
        let normalizedKey: NormalizedResourceKey;
        let boundFetcher: (signal: AbortSignal) => Promise<TData>;

        if (fetcher) {
            normalizedKey = normalizeResourceKey(key);
            // Snapshot independently from `normalizedKey` so a fetcher mutating
            // its 3rd argument can never corrupt the cache entry's stored key.
            const fetcherKey = (typeof key === 'string' ? key : normalizeResourceKey(key)) as TKey;
            boundFetcher = (signal: AbortSignal) => fetcher(this.http, signal, fetcherKey);
        } else if (typeof key === 'string') {
            if (key.trim().length === 0) {
                throw new TypeError(
                    'PlatformClient.resource() requires a non-empty URL string when no fetcher is provided.',
                );
            }
            const url = key;
            normalizedKey = normalizeResourceKey(deriveResourceKeyFromUrl(url));
            boundFetcher = async (signal: AbortSignal) => {
                const response = await this.http.get<TData>(url, { signal });
                return response.data;
            };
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

    mutation<TVars, TData>(
        fn: (http: ApiClient, variables: TVars) => Promise<TData>,
        options: PlatformMutationOptions<TVars, TData> = {},
    ): Mutation<TVars, TData> {
        return new Mutation<TVars, TData>((variables) => fn(this.http, variables), {
            onSuccess: async (data, variables) => {
                if (options.invalidates && options.invalidates.length > 0) {
                    await Promise.all(options.invalidates.map((prefix) => this.invalidate(prefix)));
                }
                await options.onSuccess?.(data, variables);
            },
            onError: options.onError,
            onCallbackError: options.onCallbackError,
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
