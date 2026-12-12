import {
    Mutation,
    type HttpError,
    type MutationCallbackPhase,
    type MutationState,
    type MutationStatus,
    type PlatformClient,
    type PlatformMutationConfig,
    type PlatformRequestMutationConfig,
    type StandardSchemaV1,
    type UnwrapHttpResponse,
} from '@bank-http/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { usePlatformClient } from './context';

const IDLE_MUTATION_STATE: MutationState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
});

const getServerSnapshot = <TData>(): MutationState<TData> => IDLE_MUTATION_STATE;

/**
 * Reactive React hook result returned by `useMutation()`.
 * Symmetrical with `@bank-http/angular`'s `HttpMutationRef`.
 */
export interface HttpMutationResult<TVars, TData> {
    readonly state: MutationState<TData>;
    readonly status: MutationStatus;
    readonly data: TData | undefined;
    readonly error: HttpError | undefined;
    readonly isPending: boolean;
    readonly isSuccess: boolean;
    readonly isError: boolean;
    /** Event-handler-safe fire-and-forget trigger (captures errors in `error` without unhandled rejections). */
    readonly mutate: (variables: TVars) => void;
    /** Promise-based trigger resolving with response data or rejecting with `HttpError`. */
    readonly mutateAsync: (variables: TVars) => Promise<TData>;
    /** Restores mutation state back to `idle` and ignores stale completions. */
    readonly reset: () => void;
}

class MutationController<TVars, TResult> {
    private client: PlatformClient;
    private config: PlatformMutationConfig<TVars, TResult>;
    private mounted = true;
    readonly mutation: Mutation<TVars, UnwrapHttpResponse<TResult>>;

    constructor(initialClient: PlatformClient, initialConfig: PlatformMutationConfig<TVars, TResult>) {
        this.client = initialClient;
        this.config = initialConfig;

        this.mutation = new Mutation<TVars, UnwrapHttpResponse<TResult>>(
            async (variables) => {
                const current = this.config;
                const runner = this.client.mutation<TVars, TResult>({
                    ...current,
                    onSuccess: undefined,
                    onError: undefined,
                    onCallbackError: current.onCallbackError
                        ? (error: unknown, phase: MutationCallbackPhase, vars: TVars) =>
                              this.mounted ? current.onCallbackError?.(error, phase, vars) : undefined
                        : undefined,
                });
                return runner.mutateAsync(variables);
            },
            {
                onSuccess: (data, variables) => (this.mounted ? this.config.onSuccess?.(data, variables) : undefined),
                onError: (error, variables) => (this.mounted ? this.config.onError?.(error, variables) : undefined),
                onCallbackError: (error, phase, variables) =>
                    this.mounted ? this.config.onCallbackError?.(error, phase, variables) : undefined,
            },
        );
    }

    sync(client: PlatformClient, config: PlatformMutationConfig<TVars, TResult>): void {
        this.client = client;
        this.config = config;
    }

    markMounted(): void {
        this.mounted = true;
    }

    markUnmounted(): void {
        this.mounted = false;
        this.mutation.reset();
    }
}

/**
 * Connects a `PlatformClient` `Mutation` to React via `useSyncExternalStore`.
 *
 * Accepts either a declarative `request` builder (defaulting to `POST`, with
 * optional `parse` mapper) or an imperative `mutationFn` (which automatically
 * unwraps `HttpResponse<T>` when returned directly).
 *
 * On unmount, suppresses component-scoped callbacks (`onSuccess`, `onError`,
 * `onCallbackError`) for any still-in-flight write — without aborting the HTTP
 * request or skipping `invalidates`, so an accepted banking write always keeps
 * the shared cache consistent even if the user navigates away.
 */
export function useMutation<TVars = void, TData = unknown>(
    config: Omit<PlatformRequestMutationConfig<TVars, TData>, 'parse'> & {
        readonly parse: StandardSchemaV1<unknown, TData>;
    },
): HttpMutationResult<TVars, UnwrapHttpResponse<TData>>;
export function useMutation<TVars = void, TResult = unknown>(
    config: PlatformMutationConfig<TVars, TResult>,
): HttpMutationResult<TVars, UnwrapHttpResponse<TResult>>;
export function useMutation<TVars = void, TResult = unknown>(
    config: PlatformMutationConfig<TVars, TResult>,
): HttpMutationResult<TVars, UnwrapHttpResponse<TResult>> {
    type TData = UnwrapHttpResponse<TResult>;

    const client = usePlatformClient();
    const [controller] = useState(() => new MutationController(client, config));

    useEffect(() => {
        controller.sync(client, config);
    });

    useEffect(() => {
        controller.markMounted();
        return () => {
            controller.markUnmounted();
        };
    }, [controller]);

    const mutation = controller.mutation;
    const subscribe = useCallback((onStoreChange: () => void) => mutation.subscribe(onStoreChange), [mutation]);
    const getSnapshot = useCallback(() => mutation.getSnapshot(), [mutation]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot<TData>);

    const mutate = useCallback((variables: TVars) => mutation.mutate(variables), [mutation]);
    const mutateAsync = useCallback((variables: TVars) => mutation.mutateAsync(variables), [mutation]);
    const reset = useCallback(() => mutation.reset(), [mutation]);

    return {
        state,
        status: state.status,
        data: state.data,
        error: state.error,
        isPending: state.status === 'loading',
        isSuccess: state.status === 'success',
        isError: state.status === 'error',
        mutate,
        mutateAsync,
        reset,
    };
}
