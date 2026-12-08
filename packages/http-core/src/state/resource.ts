import { isHttpError, normalizeUnknownError, type HttpError } from '../http/errors.js';
import { Subscribable } from './subscribable.js';

export type ResourceStatus = 'idle' | 'loading' | 'success' | 'error';

export interface ResourceState<TData> {
    readonly status: ResourceStatus;
    readonly data: TData | undefined;
    readonly error: HttpError | undefined;
    /**
     * `true` during both initial loads (`status === 'loading'`) and background
     * refetches (`status === 'success'`), allowing UIs to keep previous data
     * visible while showing a subtle refresh indicator.
     */
    readonly isFetching: boolean;
}

export type ResourceFetcher<TData> = (signal: AbortSignal) => Promise<TData>;

const INITIAL_STATE: ResourceState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
    isFetching: false,
});

/**
 * Framework-agnostic async state machine for read operations (`GET`).
 *
 * Centralizes request deduplication, stale-response protection (`requestVersion`),
 * real `AbortController` cancellation, and atomic immutable state transitions
 * so every framework adapter remains a thin reactive bridge.
 */
export class Resource<TData> extends Subscribable {
    private state: ResourceState<TData> = INITIAL_STATE;
    private fetcher: ResourceFetcher<TData>;
    private inflight: Promise<TData | undefined> | undefined;
    private activeController: AbortController | undefined;
    private requestVersion = 0;

    constructor(fetcher: ResourceFetcher<TData>) {
        super();
        this.fetcher = fetcher;
    }

    readonly getSnapshot = (): ResourceState<TData> => this.state;

    /**
     * Updates the fetcher closure when a new consumer subscribes to an existing
     * cached key, preventing stale-closure bugs across re-renders or route reuse.
     */
    setFetcher(fetcher: ResourceFetcher<TData>): void {
        this.fetcher = fetcher;
    }

    /**
     * Executes the fetcher with in-flight deduplication: concurrent callers on
     * the same key share the active promise instead of issuing duplicate calls.
     */
    fetch(): Promise<TData | undefined> {
        if (this.inflight) {
            return this.inflight;
        }

        const version = ++this.requestVersion;
        const controller = new AbortController();
        this.activeController = controller;

        this.commit({
            status: this.state.data === undefined ? 'loading' : this.state.status,
            data: this.state.data,
            error: undefined,
            isFetching: true,
        });

        const promise = this.fetcher(controller.signal).then(
            (data) => {
                if (version !== this.requestVersion) {
                    return undefined;
                }
                this.inflight = undefined;
                this.activeController = undefined;
                // Single atomic commit avoids double notifications (one for data, one for isFetching).
                this.commit({
                    status: 'success',
                    data,
                    error: undefined,
                    isFetching: false,
                });
                return data;
            },
            (error: unknown) => {
                if (version !== this.requestVersion) {
                    return undefined;
                }
                this.inflight = undefined;
                this.activeController = undefined;

                // Intentional cancellation (unmount / route change) must not surface as a UI error.
                if (isHttpError(error) && error.code === 'ABORTED_ERROR') {
                    this.commit({
                        status: this.state.data === undefined ? 'idle' : 'success',
                        data: this.state.data,
                        error: undefined,
                        isFetching: false,
                    });
                    return undefined;
                }

                this.commit({
                    status: 'error',
                    data: this.state.data,
                    error: normalizeUnknownError(error),
                    isFetching: false,
                });
                return undefined;
            },
        );

        this.inflight = promise;
        return promise;
    }

    /** Triggers a fetch only when the resource has not been loaded yet. */
    fetchIfIdle(): Promise<TData | undefined> | undefined {
        if (this.state.status === 'idle' && !this.inflight) {
            return this.fetch();
        }
        return undefined;
    }

    /** Aborts any active network request and invalidates pending promise callbacks. */
    cancel(): void {
        if (!this.activeController && !this.inflight) {
            return;
        }
        this.requestVersion += 1;
        this.activeController?.abort();
        this.activeController = undefined;
        this.inflight = undefined;

        if (this.state.isFetching) {
            this.commit({
                status: this.state.data === undefined ? 'idle' : this.state.status,
                data: this.state.data,
                error: this.state.error,
                isFetching: false,
            });
        }
    }

    /** Cancels in-flight work and restores the resource back to `idle`. */
    reset(): void {
        this.requestVersion += 1;
        this.activeController?.abort();
        this.activeController = undefined;
        this.inflight = undefined;
        this.commit(INITIAL_STATE);
    }

    private commit(next: ResourceState<TData>): void {
        this.state = Object.freeze(next);
        this.notify();
    }
}
