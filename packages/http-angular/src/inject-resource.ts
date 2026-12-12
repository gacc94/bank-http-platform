import {
    assertInInjectionContext,
    computed,
    effect,
    inject,
    Injector,
    PendingTasks,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    hashResourceInput,
    IDLE_RESOURCE_STATE,
    isInactiveResourceInput,
    type HttpError,
    type PlatformResourceFetcher,
    type PlatformResourceOptions,
    type Resource,
    type ResourceKey,
    type ResourceRequest,
    type ResourceState,
    type ResourceStatus,
    type StandardSchemaV1,
    type UnwrapHttpResponse,
} from '@bank-http/core';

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
    /**
     * `true` during initial load when no previous data is available, including
     * the initial render frame before Angular flushes the first `effect()` for
     * an active resource (preventing empty-state flashes).
     */
    readonly isLoading: Signal<boolean>;
    /** `true` during both initial load and background refetches. */
    readonly isFetching: Signal<boolean>;
    readonly isError: Signal<boolean>;
    readonly isSuccess: Signal<boolean>;
    /** Forces a fresh network fetch, cancelling any stale in-flight request. */
    readonly reload: () => Promise<TData | undefined>;
}

export interface InjectResourceOptions<TData = unknown> extends PlatformResourceOptions<TData> {
    /**
     * Disables automatic fetching when `false` (accepts a reactive Signal-reading
     * function). While disabled, the resource resets to `IDLE_RESOURCE_STATE` so
     * stale or unauthorized banking data is not left visible on screen.
     */
    enabled?: boolean | (() => boolean);
    injector?: Injector;
}

export type ResourceFetcherFn<TResult, TKey extends ResourceKey = ResourceKey> = PlatformResourceFetcher<TResult, TKey>;

export type ResourceRequestInput = string | ResourceRequest | null | undefined;

type ResolvedResourceInput<TKey extends ResourceKey> =
    | { readonly active: false; readonly hash: null }
    | { readonly active: true; readonly hash: string; readonly input: TKey | ResourceRequest };

/**
 * Standard Schema v1 declarative overload prioritizing schema output inference
 * over callable schema signatures (such as ArkType).
 */
export function injectResource<TData = unknown>(
    requestOrFn: ResourceRequestInput | (() => ResourceRequestInput),
    options: Omit<InjectResourceOptions<TData>, 'parse'> & {
        readonly parse: StandardSchemaV1<unknown, TData>;
    },
): HttpResourceRef<TData>;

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
 * Resolves the canonical key hash inside a memoized `computed` so unrelated
 * Signal changes or freshly allocated equivalent request objects never trigger
 * spurious aborts or refetches, and registers active fetches with Angular's
 * `PendingTasks` for SSR stability.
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
    const hasCustomFetcher = Boolean(customFetcher);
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
    const pendingTasks = injector.get(PendingTasks, null);
    const stateSignal = signal<ResourceState<TData>>(IDLE_RESOURCE_STATE);
    let activeResource: Resource<TData> | undefined;

    // Stabilize key/request resolution by canonical hash so equivalent object
    // allocations or unrelated Signal reads never re-run the fetch effect.
    const resolved = computed<ResolvedResourceInput<TKey>>(
        () => {
            const isEnabled = typeof options.enabled === 'function' ? options.enabled() : (options.enabled ?? true);
            if (!isEnabled) {
                return { active: false, hash: null };
            }
            const rawInput = typeof keyOrRequestOrFn === 'function' ? keyOrRequestOrFn() : keyOrRequestOrFn;
            if (isInactiveResourceInput(rawInput, hasCustomFetcher)) {
                return { active: false, hash: null };
            }
            const activeInput = rawInput as TKey | ResourceRequest;
            return {
                active: true,
                hash: hashResourceInput(activeInput, hasCustomFetcher),
                input: activeInput,
            };
        },
        { equal: (a, b) => a.hash === b.hash },
    );

    const isActive = computed(() => resolved().active);

    effect(
        (onCleanup) => {
            const current = resolved();

            // Perform subscription, state syncing, and fetch trigger inside `untracked`
            // so signal writes or core reads never create feedback loops.
            untracked(() => {
                if (!current.active) {
                    activeResource = undefined;
                    stateSignal.set(IDLE_RESOURCE_STATE);
                    return;
                }

                const resource = customFetcher
                    ? (client.resource<TData, TKey>(current.input as TKey, customFetcher) as Resource<TData>)
                    : client.resource<TData>(current.input as string | ResourceRequest, { parse: options.parse });
                activeResource = resource;
                stateSignal.set(resource.getSnapshot());

                const unsubscribe = resource.subscribe(() => {
                    stateSignal.set(resource.getSnapshot());
                });

                if (resource.getSnapshot().status === 'idle') {
                    const done = pendingTasks?.add();
                    void Promise.resolve(resource.fetchIfIdle()).finally(() => {
                        done?.();
                    });
                }

                onCleanup(() => {
                    unsubscribe();
                    if (activeResource === resource) {
                        activeResource = undefined;
                    }
                    // Defer abort check to a microtask so synchronous observer handoffs
                    // subscribing to the same cached key do not cancel an in-flight request.
                    queueMicrotask(() => {
                        if (!resource.hasObservers) {
                            resource.cancel();
                        }
                    });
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
        isLoading: computed(() => {
            const current = readonlyState();
            return current.status === 'loading' || (current.status === 'idle' && isActive());
        }),
        isFetching: computed(() => readonlyState().isFetching),
        isError: computed(() => readonlyState().status === 'error'),
        isSuccess: computed(() => readonlyState().status === 'success'),
        reload: () => (activeResource ? activeResource.refetch() : Promise.resolve(undefined)),
    };
}
