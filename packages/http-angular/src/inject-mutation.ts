import {
    assertInInjectionContext,
    computed,
    DestroyRef,
    inject,
    Injector,
    runInInjectionContext,
    signal,
    type Signal,
} from '@angular/core';
import type {
    HttpError,
    MutationCallbackPhase,
    MutationState,
    MutationStatus,
    PlatformFnMutationConfig,
    PlatformMutationConfig,
    PlatformRequestMutationConfig,
    ResponseParserFn,
    StandardSchemaV1,
    UnwrapHttpResponse,
} from '@bank-http/core';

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

export interface InjectMutationOptions {
    injector?: Injector;
    /** Explicit `DestroyRef` when supplying a custom `Injector` that does not provide one. */
    destroyRef?: DestroyRef;
}

/**
 * Connects a `PlatformClient` `Mutation<TVars, TData>` to Angular Signals using
 * a declarative `request` builder (symmetrical with `injectResource`) returned
 * from a DI-aware factory callback (or passed directly as a config object).
 *
 * On `DestroyRef`, unsubscribes, resets local state, and suppresses
 * component-scoped callbacks (`onSuccess`, `onError`, `onCallbackError`) for
 * any still-in-flight write — without aborting the HTTP request or skipping
 * `invalidates`, so an accepted banking write always keeps the shared cache
 * consistent even if the user navigates away.
 */
type InjectMutationInput<TVars, TResult, TSchemaOutput> =
    | PlatformFnMutationConfig<TVars, TResult>
    | (Omit<
          PlatformRequestMutationConfig<TVars, [TSchemaOutput] extends [never] ? TResult : TSchemaOutput>,
          'parse'
      > & {
          readonly parse?: StandardSchemaV1<unknown, TSchemaOutput> | ResponseParserFn<TResult>;
      });

export function injectMutation<TVars = void, TResult = unknown, TSchemaOutput = never>(
    configOrFactory:
        | InjectMutationInput<TVars, TResult, TSchemaOutput>
        | (() => InjectMutationInput<TVars, TResult, TSchemaOutput>),
    options?: InjectMutationOptions,
): HttpMutationRef<TVars, [TSchemaOutput] extends [never] ? UnwrapHttpResponse<TResult> : TSchemaOutput> {
    type TData = [TSchemaOutput] extends [never] ? UnwrapHttpResponse<TResult> : TSchemaOutput;

    let injector: Injector;
    if (options?.injector) {
        injector = options.injector;
    } else {
        assertInInjectionContext(injectMutation);
        injector = inject(Injector);
    }

    const client = injectPlatformClient({ injector });
    const destroyRef = options?.destroyRef ?? resolveFromInjector(DestroyRef, injectMutation, injector);
    if (!destroyRef) {
        throw new Error(
            'No DestroyRef found for injectMutation(). Pass options.destroyRef or use an Injector providing DestroyRef to prevent subscription leaks.',
        );
    }

    const config = (
        typeof configOrFactory === 'function' ? runInInjectionContext(injector, configOrFactory) : configOrFactory
    ) as PlatformMutationConfig<TVars, TData>;

    let destroyed = false;
    const mutation = client.mutation<TVars, TData>({
        ...config,
        onSuccess: config.onSuccess
            ? (data, variables) => (destroyed ? undefined : config.onSuccess?.(data, variables))
            : undefined,
        onError: config.onError
            ? (error: HttpError, variables: TVars) => (destroyed ? undefined : config.onError?.(error, variables))
            : undefined,
        onCallbackError: config.onCallbackError
            ? (error: unknown, phase: MutationCallbackPhase, variables: TVars) =>
                  destroyed ? undefined : config.onCallbackError?.(error, phase, variables)
            : undefined,
    });

    const stateSignal = signal<MutationState<TData>>(mutation.getSnapshot() as MutationState<TData>);
    const unsubscribe = mutation.subscribe(() => {
        stateSignal.set(mutation.getSnapshot() as MutationState<TData>);
    });

    destroyRef.onDestroy(() => {
        destroyed = true;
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
        mutateAsync: (variables: TVars) => mutation.mutateAsync(variables) as Promise<TData>,
        reset: () => mutation.reset(),
    };
}
