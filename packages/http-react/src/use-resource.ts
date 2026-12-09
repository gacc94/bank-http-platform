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
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { usePlatformClient } from './context';

/**
 * Reactive React hook result returned by `useResource()`.
 * Symmetrical with `@bank/http-angular`'s `HttpResourceRef`.
 */
export interface HttpResourceResult<TData> {
    readonly state: ResourceState<TData>;
    readonly status: ResourceStatus;
    readonly data: TData | undefined;
    readonly error: HttpError | undefined;
    /** `true` only during initial load when no previous data is available. */
    readonly isLoading: boolean;
    /** `true` during both initial load and background refetches. */
    readonly isFetching: boolean;
    readonly isError: boolean;
    readonly isSuccess: boolean;
    /** Forces a fresh network fetch, cancelling any stale in-flight request. */
    readonly reload: () => Promise<TData | undefined>;
}

export interface UseResourceOptions<TData = unknown> extends PlatformResourceOptions<TData> {
    /** Disables automatic fetching when `false`. */
    readonly enabled?: boolean;
}

export type ResourceFetcherFn<TResult, TKey extends ResourceKey = ResourceKey> = PlatformResourceFetcher<TResult, TKey>;

export type ResourceRequestInput = string | ResourceRequest | null | undefined;

const noopSubscribe = (): (() => void) => () => {};
const getIdleSnapshot = <TData>(): ResourceState<TData> => IDLE_RESOURCE_STATE;

/**
 * Primary declarative overload: accepts a URL string or `ResourceRequest`
 * (`{ url, params, headers, method, credentials, ... }`) with optional `parse`
 * mapper/validator. Passing `null`, `undefined`, or an empty URL skips fetching
 * cleanly.
 */
export function useResource<TData = unknown>(
    request: ResourceRequestInput,
    options?: UseResourceOptions<TData>,
): HttpResourceResult<TData>;

/**
 * Advanced overload connecting a shared `PlatformClient` `Resource` with a
 * custom fetcher via `useSyncExternalStore`. Automatically binds `AbortSignal`
 * to `http`, snapshots `key` as a single source of truth, and unwraps
 * `HttpResponse<T>` when returned directly.
 */
export function useResource<TResult, TKey extends ResourceKey = ResourceKey>(
    key: TKey | null | undefined,
    fetcher: ResourceFetcherFn<TResult, TKey>,
    options?: Omit<UseResourceOptions, 'parse'>,
): HttpResourceResult<UnwrapHttpResponse<TResult>>;

export function useResource<TData, TKey extends ResourceKey = ResourceKey>(
    keyOrRequest: TKey | ResourceRequest | null | undefined,
    fetcherOrOptions?: ResourceFetcherFn<TData, TKey> | UseResourceOptions<TData>,
    maybeOptions?: UseResourceOptions<TData>,
): HttpResourceResult<TData> {
    const client = usePlatformClient();
    const customFetcher = typeof fetcherOrOptions === 'function' ? fetcherOrOptions : undefined;
    const options: UseResourceOptions<TData> =
        (typeof fetcherOrOptions === 'function' ? maybeOptions : fetcherOrOptions) ?? {};

    const isEnabled = options.enabled ?? true;
    const isInactive =
        !isEnabled ||
        keyOrRequest === null ||
        keyOrRequest === undefined ||
        (!customFetcher && typeof keyOrRequest === 'string' && keyOrRequest.trim().length === 0) ||
        (!customFetcher && isResourceRequest(keyOrRequest) && keyOrRequest.url.trim().length === 0);

    // `PlatformClient.resource()` deduplicates by deterministic key hash and
    // returns the exact same `Resource` instance across re-renders for
    // equivalent inline request objects while keeping the latest fetcher/parse.
    const resource: Resource<TData> | undefined = isInactive
        ? undefined
        : customFetcher
          ? (client.resource<TData, TKey>(keyOrRequest as TKey, customFetcher) as Resource<TData>)
          : client.resource<TData>(keyOrRequest as string | ResourceRequest, { parse: options.parse });

    const subscribe = useCallback(
        (onStoreChange: () => void) => (resource ? resource.subscribe(onStoreChange) : noopSubscribe()),
        [resource],
    );
    const getSnapshot = useCallback<() => ResourceState<TData>>(
        () => (resource ? resource.getSnapshot() : IDLE_RESOURCE_STATE),
        [resource],
    );

    // Declared BEFORE the fetch effect so React unsubscribes observers first
    // on unmount/key-change, allowing `!resource.hasObservers` to guard abort.
    const state = useSyncExternalStore(subscribe, getSnapshot, getIdleSnapshot<TData>);

    useEffect(() => {
        if (!resource) {
            return undefined;
        }

        void resource.fetchIfIdle();

        return () => {
            // Only abort an in-flight request when no other live observer
            // is still subscribed to the same shared cached resource key.
            if (!resource.hasObservers) {
                resource.cancel();
            }
        };
    }, [resource]);

    const reload = useCallback(() => (resource ? resource.refetch() : Promise.resolve(undefined)), [resource]);

    return {
        state,
        status: state.status,
        data: state.data,
        error: state.error,
        isLoading: state.status === 'loading',
        isFetching: state.isFetching,
        isError: state.status === 'error',
        isSuccess: state.status === 'success',
        reload,
    };
}
