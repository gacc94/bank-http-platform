import { normalizeUnknownError, type HttpError } from '../http/errors.js';
import { Subscribable } from './subscribable.js';

export type MutationStatus = 'idle' | 'loading' | 'success' | 'error';

export interface MutationState<TData> {
    readonly status: MutationStatus;
    readonly data: TData | undefined;
    readonly error: HttpError | undefined;
}

export type MutationFn<TVars, TData> = (variables: TVars) => Promise<TData>;

export interface MutationCallbacks<TVars, TData> {
    onSuccess?: (data: TData, variables: TVars) => void | Promise<void>;
    onError?: (error: HttpError, variables: TVars) => void;
}

const INITIAL_STATE: MutationState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
});

/**
 * Framework-agnostic state machine for imperative write operations (`POST`,
 * `PUT`, `DELETE`).
 *
 * Exposes two explicit execution methods matching TanStack Query semantics:
 * - `mutate(vars)`: fire-and-forget safe for UI event handlers (stores errors
 *   in state without triggering an Unhandled Promise Rejection).
 * - `mutateAsync(vars)`: returns a Promise that resolves with data or rejects
 *   with `HttpError` for imperative `async/await` flows.
 */
export class Mutation<TVars, TData> extends Subscribable {
    private state: MutationState<TData> = INITIAL_STATE;
    private executionId = 0;

    constructor(
        private readonly fn: MutationFn<TVars, TData>,
        private readonly callbacks: MutationCallbacks<TVars, TData> = {},
    ) {
        super();
    }

    readonly getSnapshot = (): MutationState<TData> => this.state;

    mutate(variables: TVars): void {
        void this.mutateAsync(variables).catch(() => {
            // Error is already captured in `state.error` and forwarded to `onError`.
        });
    }

    async mutateAsync(variables: TVars): Promise<TData> {
        const currentId = ++this.executionId;
        this.commit({
            status: 'loading',
            data: undefined,
            error: undefined,
        });

        try {
            const data = await this.fn(variables);
            if (currentId === this.executionId) {
                this.commit({
                    status: 'success',
                    data,
                    error: undefined,
                });
            }
            await this.callbacks.onSuccess?.(data, variables);
            return data;
        } catch (error) {
            const normalized = normalizeUnknownError(error);
            if (currentId === this.executionId) {
                this.commit({
                    status: 'error',
                    data: undefined,
                    error: normalized,
                });
            }
            this.callbacks.onError?.(normalized, variables);
            throw normalized;
        }
    }

    reset(): void {
        this.executionId += 1;
        this.commit(INITIAL_STATE);
    }

    private commit(next: MutationState<TData>): void {
        this.state = Object.freeze(next);
        this.notify();
    }
}
