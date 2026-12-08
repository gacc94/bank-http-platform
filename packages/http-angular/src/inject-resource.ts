import {
    assertInInjectionContext,
    computed,
    effect,
    inject,
    Injector,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import type { ApiClient, HttpError, Resource, ResourceKey, ResourceState, ResourceStatus } from '@bank/http-core';

import { injectPlatformClient } from './tokens';

const IDLE_RESOURCE_STATE: ResourceState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
    isFetching: false,
});

/**
 * Reactive Angular Signals handle returned by `injectResource()`.
 * Prefixed with `Http` to avoid colliding with `@angular/core`'s `ResourceRef`.
 */
export interface HttpResourceRef<TData> {
    readonly state: Signal<ResourceState<TData>>;
    readonly status: Signal<ResourceStatus>;
    readonly data: Signal<TData | undefined>;
    readonly error: Signal<HttpError | undefined>;
    /** `true` only during initial load when no previous data is available. */
    readonly isLoading: Signal<boolean>;
    /** `true` during both initial load and background refetches. */
    readonly isFetching: Signal<boolean>;
    readonly isError: Signal<boolean>;
    readonly isSuccess: Signal<boolean>;
    /** Forces a fresh network fetch, cancelling any stale in-flight request. */
    readonly reload: () => Promise<TData | undefined>;
}

export interface InjectResourceOptions {
    /** Disables automatic fetching when `false` (accepts a reactive Signal-reading function). */
    enabled?: boolean | (() => boolean);
    injector?: Injector;
}

export type ResourceFetcherFn<TData, TKey extends ResourceKey = ResourceKey> = (
    http: ApiClient,
    signal: AbortSignal,
    key: TKey,
) => Promise<TData>;

/**
 * Shorthand `GET` resource: derives the cache key directly from the URL (static
 * or reactive Signal function) and unwraps `response.data`, avoiding URL
 * duplication between key and fetcher. Returning `null`, `undefined`, or an
 * empty string skips fetching cleanly.
 */
export function injectResource<TData>(
    urlOrFn: string | null | undefined | (() => string | null | undefined),
    options?: InjectResourceOptions,
): HttpResourceRef<TData>;

/**
 * Connects a shared `PlatformClient` `Resource<TData>` with a custom fetcher to
 * Angular Signals (for tuple keys with filter objects, payload transformations,
 * or composed requests). Passes the resolved `key` as the 3rd argument so the
 * cache key remains the single source of truth for the request URL and params.
 *
 * Uses `effect()` + `untracked()` so multiple components observing the same key
 * share one cached `Resource` instance (and never abort each other's in-flight
 * requests on destroy). Because Angular executes effects during change detection,
 * initial transitions move asynchronously from `idle` to `loading`.
 */
export function injectResource<TData, TKey extends ResourceKey = ResourceKey>(
    keyOrFn: TKey | null | undefined | (() => TKey | null | undefined),
    fetcher: ResourceFetcherFn<TData, TKey>,
    options?: InjectResourceOptions,
): HttpResourceRef<TData>;

export function injectResource<TData, TKey extends ResourceKey = ResourceKey>(
    keyOrFn: TKey | null | undefined | (() => TKey | null | undefined),
    fetcherOrOptions?: ResourceFetcherFn<TData, TKey> | InjectResourceOptions,
    maybeOptions?: InjectResourceOptions,
): HttpResourceRef<TData> {
    const customFetcher = typeof fetcherOrOptions === 'function' ? fetcherOrOptions : undefined;
    const options: InjectResourceOptions =
        (typeof fetcherOrOptions === 'function' ? maybeOptions : fetcherOrOptions) ?? {};

    let injector: Injector;
    if (options.injector) {
        injector = options.injector;
    } else {
        assertInInjectionContext(injectResource);
        injector = inject(Injector);
    }

    const client = injectPlatformClient({ injector });
    const stateSignal = signal<ResourceState<TData>>(IDLE_RESOURCE_STATE);
    let activeResource: Resource<TData> | undefined;

    effect(
        (onCleanup) => {
            const isEnabled = typeof options.enabled === 'function' ? options.enabled() : (options.enabled ?? true);
            const resolvedKey = isEnabled ? (typeof keyOrFn === 'function' ? keyOrFn() : keyOrFn) : undefined;

            // Perform subscription, state syncing, and fetch trigger inside `untracked`
            // so signal writes or core reads never create feedback loops.
            untracked(() => {
                if (
                    resolvedKey === null ||
                    resolvedKey === undefined ||
                    (!customFetcher && typeof resolvedKey === 'string' && resolvedKey.trim().length === 0)
                ) {
                    activeResource = undefined;
                    stateSignal.set(IDLE_RESOURCE_STATE);
                    return;
                }

                let boundFetcher: (http: ApiClient, abortSignal: AbortSignal) => Promise<TData>;
                if (customFetcher) {
                    const keySnapshot = resolvedKey;
                    boundFetcher = (http, abortSignal) => customFetcher(http, abortSignal, keySnapshot);
                } else if (typeof resolvedKey === 'string') {
                    const url = resolvedKey;
                    boundFetcher = async (http, abortSignal) => {
                        const response = await http.get<TData>(url, { signal: abortSignal });
                        return response.data;
                    };
                } else {
                    throw new TypeError('injectResource() requires a fetcher function when using a tuple ResourceKey.');
                }

                const resource = client.resource<TData>(resolvedKey, boundFetcher);
                activeResource = resource;
                stateSignal.set(resource.getSnapshot());

                const unsubscribe = resource.subscribe(() => {
                    stateSignal.set(resource.getSnapshot());
                });

                void resource.fetchIfIdle();

                onCleanup(() => {
                    unsubscribe();
                    if (activeResource === resource) {
                        activeResource = undefined;
                    }
                    // Only abort an in-flight request when no other live observer
                    // is still subscribed to the same shared cached resource key.
                    if (!resource.hasObservers) {
                        resource.cancel();
                    }
                });
            });
        },
        { injector },
    );

    const readonlyState = stateSignal.asReadonly();

    return {
        state: readonlyState,
        status: computed(() => readonlyState().status),
        data: computed(() => readonlyState().data),
        error: computed(() => readonlyState().error),
        isLoading: computed(() => readonlyState().status === 'loading'),
        isFetching: computed(() => readonlyState().isFetching),
        isError: computed(() => readonlyState().status === 'error'),
        isSuccess: computed(() => readonlyState().status === 'success'),
        reload: () => (activeResource ? activeResource.refetch() : Promise.resolve(undefined)),
    };
}
