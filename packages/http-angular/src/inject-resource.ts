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
import type {
    ApiClient,
    HttpError,
    QueryParams,
    RequestOptions,
    Resource,
    ResourceKey,
    ResourceState,
    ResourceStatus,
    RetryConfig,
} from '@bank/http-core';

import { injectPlatformClient } from './tokens';

const IDLE_RESOURCE_STATE: ResourceState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
    isFetching: false,
});

export interface ResourceRef<TData> {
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
    /** Cancels the currently active request for this resource. */
    readonly cancel: () => void;
}

export interface InjectResourceOptions {
    /** Disables automatic fetching when `false` (accepts a reactive Signal-reading function). */
    enabled?: boolean | (() => boolean);
    injector?: Injector;
}

export interface InjectHttpGetOptions extends InjectResourceOptions {
    /** Optional explicit cache key (defaults to `params ? [url, params] : url`). */
    key?: ResourceKey;
    /** Static or reactive query parameters appended to the GET request and cache key. */
    params?: QueryParams | (() => QueryParams | undefined);
    headers?: Record<string, string>;
    timeoutMs?: number;
    credentials?: RequestCredentials;
    retry?: RetryConfig | false;
    loadingKey?: string;
    trackLoading?: boolean;
}

interface ResolvedResourceSource<TData> {
    readonly key: ResourceKey;
    readonly fetcher: (http: ApiClient, signal: AbortSignal) => Promise<TData>;
}

/**
 * Connects a shared `PlatformClient` `Resource<TData>` to Angular Signals.
 * Accepts either a static `ResourceKey` or a reactive function that reads Signals;
 * returning `null` or `undefined` skips fetching cleanly without triggering a request.
 */
export function injectResource<TData>(
    keyOrFn: ResourceKey | null | undefined | (() => ResourceKey | null | undefined),
    fetcher: (http: ApiClient, signal: AbortSignal) => Promise<TData>,
    options: InjectResourceOptions = {},
): ResourceRef<TData> {
    return createReactiveResourceRef<TData>(() => {
        const isEnabled = typeof options.enabled === 'function' ? options.enabled() : (options.enabled ?? true);
        if (!isEnabled) {
            return undefined;
        }
        const resolvedKey = typeof keyOrFn === 'function' ? keyOrFn() : keyOrFn;
        if (resolvedKey === null || resolvedKey === undefined) {
            return undefined;
        }
        return { key: resolvedKey, fetcher };
    }, options.injector);
}

/**
 * Ergonomic Signal-based `GET` resource helper. Automatically derives the cache
 * key from the normalized URL (plus `params` when provided) and re-fetches
 * reactively whenever Signals read inside `urlOrFn`, `options.params`, or
 * `options.enabled` change.
 */
export function injectHttpGet<TData>(
    urlOrFn: string | null | undefined | (() => string | null | undefined),
    options: InjectHttpGetOptions = {},
): ResourceRef<TData> {
    return createReactiveResourceRef<TData>(() => {
        const isEnabled = typeof options.enabled === 'function' ? options.enabled() : (options.enabled ?? true);
        if (!isEnabled) {
            return undefined;
        }

        const resolvedUrl = typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn;
        if (resolvedUrl === null || resolvedUrl === undefined || resolvedUrl.trim().length === 0) {
            return undefined;
        }

        const resolvedParams = typeof options.params === 'function' ? options.params() : options.params;
        const resolvedKey: ResourceKey =
            options.key ?? (resolvedParams !== undefined ? [resolvedUrl, resolvedParams] : resolvedUrl);

        const requestOptions: Omit<RequestOptions, 'body'> = {
            headers: options.headers,
            params: resolvedParams,
            timeoutMs: options.timeoutMs,
            credentials: options.credentials,
            retry: options.retry,
            loadingKey: options.loadingKey,
            trackLoading: options.trackLoading,
        };

        return {
            key: resolvedKey,
            fetcher: async (http, abortSignal) => {
                const response = await http.get<TData>(resolvedUrl, { ...requestOptions, signal: abortSignal });
                return response.data;
            },
        };
    }, options.injector);
}

function createReactiveResourceRef<TData>(
    resolveSource: () => ResolvedResourceSource<TData> | undefined,
    explicitInjector?: Injector,
): ResourceRef<TData> {
    let injector: Injector;
    if (explicitInjector) {
        injector = explicitInjector;
    } else {
        assertInInjectionContext(createReactiveResourceRef);
        injector = inject(Injector);
    }

    const client = injectPlatformClient({ injector });
    const stateSignal = signal<ResourceState<TData>>(IDLE_RESOURCE_STATE);
    let activeResource: Resource<TData> | undefined;

    effect(
        (onCleanup) => {
            const source = resolveSource();

            // Perform subscription, state syncing, and fetch trigger inside `untracked`
            // so signal writes or core reads never create feedback loops or NG0600 errors.
            untracked(() => {
                if (!source) {
                    activeResource = undefined;
                    stateSignal.set(IDLE_RESOURCE_STATE);
                    return;
                }

                const resource = client.resource<TData>(source.key, source.fetcher);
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
                    // Only abort an in-flight request when no other live component
                    // is still observing the same shared cached resource key.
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
        cancel: () => {
            activeResource?.cancel();
        },
    };
}
