import { normalizeUnknownError, type HttpError } from '../http/errors.js';
import { Subscribable } from '../primitives/subscribable.js';

export type MutationStatus = 'idle' | 'loading' | 'success' | 'error';

export interface MutationState<TData> {
    readonly status: MutationStatus;
    readonly data: TData | undefined;
    readonly error: HttpError | undefined;
}

export type MutationFn<TVars, TData> = (variables: TVars) => Promise<TData>;

export interface MutationCallbacks<TVars, TData> {
    onSuccess?: (data: TData, variables: TVars) => void | Promise<void>;
    onError?: (error: HttpError, variables: TVars) => void | Promise<void>;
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

        let data: TData;
        try {
            data = await this.fn(variables);
        } catch (error) {
            const normalized = normalizeUnknownError(error);
            if (currentId === this.executionId) {
                this.commit({
                    status: 'error',
                    data: undefined,
                    error: normalized,
                });
            }
            try {
                await this.callbacks.onError?.(normalized, variables);
            } catch {
                // A faulty error callback must never mask the original HttpError.
            }
            throw normalized;
        }

        if (currentId === this.executionId) {
            this.commit({
                status: 'success',
                data,
                error: undefined,
            });
        }

        // Isolate post-success side effects (e.g. cache invalidation or UI hooks)
        // from the mutation outcome: once the server accepted the write (e.g. POST
        // movement), a failing callback must never flip state back to `error` and
        // prompt the user to re-submit an already-completed banking transaction.
        try {
            await this.callbacks.onSuccess?.(data, variables);
        } catch {
            // Post-success callback errors do not revert a completed mutation.
        }

        return data;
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
