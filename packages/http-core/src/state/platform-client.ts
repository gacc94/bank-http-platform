import { createApiClient } from '../http/api-client';
import type { ApiClient, HttpClientConfig } from '../http/types';
import {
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
     * Retrieves or creates the shared `Resource` for a given route/tuple key.
     * Multiple components subscribing to the same key share cache and in-flight
     * request deduplication automatically.
     */
    resource<TData>(
        key: ResourceKey,
        fetcher: (http: ApiClient, signal: AbortSignal) => Promise<TData>,
    ): Resource<TData> {
        const normalizedKey = normalizeResourceKey(key);
        const hash = hashResourceKey(normalizedKey);
        const boundFetcher = (signal: AbortSignal) => fetcher(this.http, signal);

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
