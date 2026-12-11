import { isHttpError, normalizeUnknownError, type HttpError } from '../http/errors';
import { Subscribable, type ExternalStore, type ListenerErrorHandler } from '../primitives/subscribable';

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

export const IDLE_RESOURCE_STATE: ResourceState<never> = Object.freeze({
    status: 'idle',
    data: undefined,
    error: undefined,
    isFetching: false,
});

export interface ResourceLifecycleHooks {
    readonly onObserverAttached?: () => void;
    readonly onAllObserversDetached?: () => void;
    readonly onListenerError?: ListenerErrorHandler;
}

/**
 * Framework-agnostic async state machine for read operations (`GET`).
 *
 * Centralizes request deduplication, stale-response protection (`requestVersion`),
 * real `AbortController` cancellation, and atomic shallow-immutable snapshots
 * (`Object.freeze` on the state container for `Object.is` referential stability
 * across external subscribers; payload `data` itself is not deep-frozen
 * to avoid runtime overhead on large collections).
 */
export class Resource<TData> extends Subscribable implements ExternalStore<ResourceState<TData>> {
    private state: ResourceState<TData> = IDLE_RESOURCE_STATE;
    private fetcher: ResourceFetcher<TData>;
    private inflight: Promise<TData | undefined> | undefined;
    private activeController: AbortController | undefined;
    private requestVersion = 0;
    private readonly lifecycle?: ResourceLifecycleHooks;

    constructor(fetcher: ResourceFetcher<TData>, lifecycle?: ResourceLifecycleHooks) {
        super({ onListenerError: lifecycle?.onListenerError });
        this.fetcher = fetcher;
        this.lifecycle = lifecycle;
    }

    protected override onSubscribe(): void {
        this.lifecycle?.onObserverAttached?.();
    }

    protected override onUnsubscribe(): void {
        if (!this.hasObservers) {
            this.lifecycle?.onAllObserversDetached?.();
        }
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
     * Executes the fetcher. By default, concurrent callers on the same key share
     * the active in-flight promise (deduplication). Pass `{ force: true }` (or
     * call `refetch()`) to cancel an in-flight request and issue a fresh one —
     * required by `PlatformClient.invalidate()` so a slow `GET` started before a
     * `POST` never masks post-mutation state.
     *
     * Never rejects by design: failures are captured into `getSnapshot().error`
     * (and return `undefined`) so reactive effects never trigger unhandled promise
     * rejections. Inspect `getSnapshot()` after awaiting if you need to check
     * whether a manual `refetch()` succeeded or failed.
     */
    fetch(options?: { force?: boolean }): Promise<TData | undefined> {
        if (this.inflight) {
            if (!options?.force) {
                return this.inflight;
            }
            this.activeController?.abort();
            this.activeController = undefined;
            this.inflight = undefined;
        }

        const version = ++this.requestVersion;
        const controller = new AbortController();
        this.activeController = controller;

        this.commit({
            status: this.state.data === undefined ? 'loading' : 'success',
            data: this.state.data,
            error: undefined,
            isFetching: true,
        });

        // Execute fetcher immediately (avoiding an extra microtask delay before
        // AbortSignal attaches) while capturing synchronous throws into a
        // rejected promise so `isFetching: true` can never get stuck.
        let fetcherPromise: Promise<TData>;
        try {
            fetcherPromise = Promise.resolve(this.fetcher(controller.signal));
        } catch (syncError) {
            fetcherPromise = Promise.reject(syncError);
        }

        const promise = fetcherPromise.then(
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

    /**
     * Cancels any in-flight request and starts a brand-new fetch, guaranteeing
     * fresh post-mutation data rather than deduplicating onto an older request.
     */
    refetch(): Promise<TData | undefined> {
        return this.fetch({ force: true });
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
                status: this.state.data === undefined ? 'idle' : 'success',
                data: this.state.data,
                error: undefined,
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
        this.commit(IDLE_RESOURCE_STATE);
    }

    private commit(next: ResourceState<TData>): void {
        this.state = Object.freeze(next);
        this.notify();
    }
}
