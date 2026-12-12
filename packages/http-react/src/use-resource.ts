import {
    IDLE_RESOURCE_STATE,
    executeResponseParser,
    isInactiveResourceInput,
    type HttpError,
    type PlatformResourceFetcher,
    type PlatformResourceOptions,
    type Resource,
    type ResourceKey,
    type ResourceRequest,
    type ResourceState,
    type ResourceStatus,
    type ResponseParser,
    type StandardSchemaV1,
    type UnwrapHttpResponse,
} from '@bank-http/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { usePlatformClient } from './context';

/**
 * Reactive React hook result returned by `useResource()`.
 * Symmetrical with `@bank-http/angular`'s `HttpResourceRef`.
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
 * Holds a stable parser wrapper identity per hook instance so inline arrow
 * functions or inline Standard Schemas (e.g. `parse: z.object({...})`) never
 * create new `PlatformClient` view entries or re-trigger `useSyncExternalStore`
 * subscriptions across re-renders, while still isolating distinct hook
 * instances sharing the same cached URL.
 */
class ParseHolder<TData> {
    private latest: ResponseParser<TData> | undefined;

    constructor(initial: ResponseParser<TData> | undefined) {
        this.latest = initial;
    }

    readonly parse = (value: unknown): TData =>
        this.latest ? executeResponseParser(this.latest, value) : (value as TData);

    sync(next: ResponseParser<TData> | undefined): void {
        this.latest = next;
    }
}

/**
 * Standard Schema v1 declarative overload prioritizing schema output inference
 * over callable schema signatures (such as ArkType).
 */
export function useResource<TData = unknown>(
    request: ResourceRequestInput,
    options: Omit<UseResourceOptions<TData>, 'parse'> & {
        readonly parse: StandardSchemaV1<unknown, TData>;
    },
): HttpResourceResult<TData>;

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

    const [parseHolder] = useState(() => new ParseHolder(options.parse));
    useEffect(() => {
        parseHolder.sync(options.parse);
    });

    const isEnabled = options.enabled ?? true;
    const isInactive = !isEnabled || isInactiveResourceInput(keyOrRequest, Boolean(customFetcher));

    // `PlatformClient.resource()` shares one cached raw network entry across
    // distinct parsers while returning a referentially stable view per hook.
    const resource: Resource<TData> | undefined = isInactive
        ? undefined
        : customFetcher
          ? (client.resource<TData, TKey>(keyOrRequest as TKey, customFetcher) as Resource<TData>)
          : client.resource<TData>(keyOrRequest as string | ResourceRequest, {
                parse: options.parse ? parseHolder.parse : undefined,
            });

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
