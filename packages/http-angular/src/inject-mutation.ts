import { computed, DestroyRef, signal, type Injector, type Signal } from '@angular/core';
import type {
    ApiClient,
    HttpError,
    MutationState,
    MutationStatus,
    PlatformMutationOptions,
    QueryParams,
    RequestOptions,
    RetryConfig,
} from '@bank/http-core';

import { injectPlatformClient, resolveFromInjector } from './tokens';

export interface MutationRef<TVars, TData> {
    readonly state: Signal<MutationState<TData>>;
    readonly status: Signal<MutationStatus>;
    readonly data: Signal<TData | undefined>;
    readonly error: Signal<HttpError | undefined>;
    readonly isPending: Signal<boolean>;
    readonly isSuccess: Signal<boolean>;
    readonly isError: Signal<boolean>;
    /** Template-safe fire-and-forget trigger (captures errors in `error()` without unhandled rejections). */
    readonly mutate: (variables: TVars) => void;
    /** Promise-based trigger resolving with response data or rejecting with `HttpError`. */
    readonly mutateAsync: (variables: TVars) => Promise<TData>;
    /** Restores mutation state back to `idle` and ignores stale completions. */
    readonly reset: () => void;
}

export interface InjectMutationOptions<TVars, TData> extends PlatformMutationOptions<TVars, TData> {
    injector?: Injector;
}

export interface InjectHttpMutationOptions<TVars, TData> extends InjectMutationOptions<TVars, TData> {
    headers?: Record<string, string>;
    params?: QueryParams;
    timeoutMs?: number;
    credentials?: RequestCredentials;
    retry?: RetryConfig | false;
    loadingKey?: string;
    trackLoading?: boolean;
}

/**
 * Connects a `PlatformClient` `Mutation<TVars, TData>` to Angular Signals,
 * automatically unsubscribing and resetting stale state on `DestroyRef`.
 */
export function injectMutation<TVars, TData>(
    fn: (http: ApiClient, variables: TVars) => Promise<TData>,
    options: InjectMutationOptions<TVars, TData> = {},
): MutationRef<TVars, TData> {
    const client = injectPlatformClient({ injector: options.injector });
    const destroyRef = resolveFromInjector(DestroyRef, injectMutation, options.injector);

    const mutation = client.mutation<TVars, TData>(fn, {
        invalidates: options.invalidates,
        onSuccess: options.onSuccess,
        onError: options.onError,
        onCallbackError: options.onCallbackError,
    });

    const stateSignal = signal<MutationState<TData>>(mutation.getSnapshot());
    const unsubscribe = mutation.subscribe(() => {
        stateSignal.set(mutation.getSnapshot());
    });

    destroyRef?.onDestroy(() => {
        unsubscribe();
        mutation.reset();
    });

    const readonlyState = stateSignal.asReadonly();

    return {
        state: readonlyState,
        status: computed(() => readonlyState().status),
        data: computed(() => readonlyState().data),
        error: computed(() => readonlyState().error),
        isPending: computed(() => readonlyState().status === 'loading'),
        isSuccess: computed(() => readonlyState().status === 'success'),
        isError: computed(() => readonlyState().status === 'error'),
        mutate: (variables: TVars) => mutation.mutate(variables),
        mutateAsync: (variables: TVars) => mutation.mutateAsync(variables),
        reset: () => mutation.reset(),
    };
}

function extractRequestOptions<TVars, TData>(
    options: InjectHttpMutationOptions<TVars, TData>,
): Omit<RequestOptions, 'body'> {
    return {
        headers: options.headers,
        params: options.params,
        timeoutMs: options.timeoutMs,
        credentials: options.credentials,
        retry: options.retry,
        loadingKey: options.loadingKey,
        trackLoading: options.trackLoading,
    };
}

/** Ergonomic Signal-based `POST` mutation helper with automatic cache invalidation. */
export function injectHttpPost<TData, TBody = void>(
    urlOrFn: string | ((body: TBody) => string),
    options: InjectHttpMutationOptions<TBody, TData> = {},
): MutationRef<TBody, TData> {
    const requestOptions = extractRequestOptions(options);
    return injectMutation<TBody, TData>(async (http, body) => {
        const url = typeof urlOrFn === 'function' ? urlOrFn(body) : urlOrFn;
        const response = await http.post<TData, TBody>(url, body, requestOptions);
        return response.data;
    }, options);
}

/** Ergonomic Signal-based `PUT` mutation helper with automatic cache invalidation. */
export function injectHttpPut<TData, TBody = void>(
    urlOrFn: string | ((body: TBody) => string),
    options: InjectHttpMutationOptions<TBody, TData> = {},
): MutationRef<TBody, TData> {
    const requestOptions = extractRequestOptions(options);
    return injectMutation<TBody, TData>(async (http, body) => {
        const url = typeof urlOrFn === 'function' ? urlOrFn(body) : urlOrFn;
        const response = await http.put<TData, TBody>(url, body, requestOptions);
        return response.data;
    }, options);
}

/** Ergonomic Signal-based `DELETE` mutation helper with automatic cache invalidation. */
export function injectHttpDelete<TData = void, TVars = void>(
    urlOrFn: string | ((variables: TVars) => string),
    options: InjectHttpMutationOptions<TVars, TData> = {},
): MutationRef<TVars, TData> {
    const requestOptions = extractRequestOptions(options);
    return injectMutation<TVars, TData>(async (http, variables) => {
        const url = typeof urlOrFn === 'function' ? urlOrFn(variables) : urlOrFn;
        const response = await http.delete<TData>(url, requestOptions);
        return response.data;
    }, options);
}
