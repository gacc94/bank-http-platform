import { computed, DestroyRef, signal, type Injector, type Signal } from '@angular/core';
import type { ApiClient, HttpError, MutationState, MutationStatus, PlatformMutationOptions } from '@bank/http-core';

import { injectPlatformClient, resolveFromInjector } from './tokens';

/**
 * Reactive Angular Signals handle returned by `injectMutation()`.
 * Symmetrical with `HttpResourceRef`.
 */
export interface HttpMutationRef<TVars, TData> {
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

/**
 * Connects a `PlatformClient` `Mutation<TVars, TData>` to Angular Signals,
 * automatically unsubscribing and resetting stale state on `DestroyRef`.
 */
export function injectMutation<TVars, TData>(
    fn: (http: ApiClient, variables: TVars) => Promise<TData>,
    options: InjectMutationOptions<TVars, TData> = {},
): HttpMutationRef<TVars, TData> {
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
