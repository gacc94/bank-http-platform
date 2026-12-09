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
import {
    IDLE_RESOURCE_STATE,
    isResourceRequest,
    type HttpError,
    type PlatformResourceFetcher,
    type PlatformResourceOptions,
    type Resource,
    type ResourceKey,
    type ResourceRequest,
    type ResourceState,
    type ResourceStatus,
    type UnwrapHttpResponse,
} from '@bank/http-core';

import { injectPlatformClient } from './tokens';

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

export interface InjectResourceOptions<TData = unknown> extends PlatformResourceOptions<TData> {
    /** Disables automatic fetching when `false` (accepts a reactive Signal-reading function). */
    enabled?: boolean | (() => boolean);
    injector?: Injector;
}

export type ResourceFetcherFn<TResult, TKey extends ResourceKey = ResourceKey> = PlatformResourceFetcher<TResult, TKey>;

export type ResourceRequestInput = string | ResourceRequest | null | undefined;

/**
 * Primary declarative overload aligned with Angular's `httpResource`:
 * accepts a static or Signal-reactive URL string or `ResourceRequest`
 * (`{ url, params, headers, method, credentials, ... }`) with optional `parse`
 * mapper/validator. Returning `null`, `undefined`, or an empty URL skips
 * fetching cleanly.
 */
export function injectResource<TData = unknown>(
    requestOrFn: ResourceRequestInput | (() => ResourceRequestInput),
    options?: InjectResourceOptions<TData>,
): HttpResourceRef<TData>;

/**
 * Advanced overload connecting a shared `PlatformClient` `Resource` with a
 * custom fetcher to Angular Signals (for composed requests or custom tuple
 * keys). Automatically binds `AbortSignal` to `http`, snapshots `key` as a
 * single source of truth, and unwraps `HttpResponse<T>` when returned directly.
 *
 * Uses `effect()` + `untracked()` so multiple components observing the same key
 * share one cached `Resource` instance (and never abort each other's in-flight
 * requests on destroy). Because Angular executes effects during change detection,
 * initial transitions move asynchronously from `idle` to `loading`.
 */
export function injectResource<TResult, TKey extends ResourceKey = ResourceKey>(
    keyOrFn: TKey | null | undefined | (() => TKey | null | undefined),
    fetcher: ResourceFetcherFn<TResult, TKey>,
    options?: Omit<InjectResourceOptions, 'parse'>,
): HttpResourceRef<UnwrapHttpResponse<TResult>>;

export function injectResource<TData, TKey extends ResourceKey = ResourceKey>(
    keyOrRequestOrFn: TKey | ResourceRequest | null | undefined | (() => TKey | ResourceRequest | null | undefined),
    fetcherOrOptions?: ResourceFetcherFn<TData, TKey> | InjectResourceOptions<TData>,
    maybeOptions?: InjectResourceOptions<TData>,
): HttpResourceRef<TData> {
    const customFetcher = typeof fetcherOrOptions === 'function' ? fetcherOrOptions : undefined;
    const options: InjectResourceOptions<TData> =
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
            const resolvedInput = isEnabled
                ? typeof keyOrRequestOrFn === 'function'
                    ? keyOrRequestOrFn()
                    : keyOrRequestOrFn
                : undefined;

            // Perform subscription, state syncing, and fetch trigger inside `untracked`
            // so signal writes or core reads never create feedback loops.
            untracked(() => {
                const isInactive =
                    resolvedInput === null ||
                    resolvedInput === undefined ||
                    (!customFetcher && typeof resolvedInput === 'string' && resolvedInput.trim().length === 0) ||
                    (!customFetcher && isResourceRequest(resolvedInput) && resolvedInput.url.trim().length === 0);

                if (isInactive) {
                    activeResource = undefined;
                    stateSignal.set(IDLE_RESOURCE_STATE);
                    return;
                }

                const resource = customFetcher
                    ? (client.resource<TData, TKey>(resolvedInput as TKey, customFetcher) as Resource<TData>)
                    : client.resource<TData>(resolvedInput as string | ResourceRequest, { parse: options.parse });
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
