export type Listener = () => void;

export type ListenerErrorHandler = (error: unknown) => void;

export interface SubscribableOptions {
    /**
     * Optional observability callback invoked when an observer listener throws
     * (or when re-entrant notifications exceed the safety round limit).
     */
    readonly onListenerError?: ListenerErrorHandler;
}

/**
 * Push/Pull (External Store) contract implemented by reactive stores in
 * `@bank-http/core` (`LoadingManager`, `Resource`, `Mutation`, and shared
 * resource views). Guarantees compatibility with framework bridges such as
 * React `useSyncExternalStore` and Angular signal subscriptions.
 */
export interface ExternalStore<TSnapshot> {
    readonly subscribe: (listener: Listener) => () => void;
    readonly getSnapshot: () => TSnapshot;
    readonly hasObservers: boolean;
}

const MAX_NOTIFY_ROUNDS = 100;

/**
 * Minimal framework-agnostic Observer primitive powering reactive stores in
 * `@bank-http/core` (`LoadingManager`, `Resource`, `Mutation`).
 *
 * Uses a Push/Pull (External Store) model: `notify()` signals *that* state changed
 * without pushing payloads, and subscribers pull an immutable snapshot via
 * `getSnapshot()`.
 *
 * Semantics:
 * - Listener storage is private (`#listeners`) so subclasses cannot bypass lifecycle hooks.
 * - Subscribing the same listener reference multiple times is reference-counted:
 *   `notify()` invokes it once, `onSubscribe`/`onUnsubscribe` stay balanced 1-to-1,
 *   and unsubscribing one handle does not prematurely detach another handle.
 * - Re-entrant `notify()` calls triggered synchronously inside a listener are coalesced
 *   into a subsequent iterative pass (never recursing into the active listener) and
 *   capped at `MAX_NOTIFY_ROUNDS` to prevent infinite loops. Each pass snapshots active
 *   listeners and skips any removed mid-broadcast.
 */
export class Subscribable {
    readonly #listeners = new Map<Listener, number>();
    readonly #listenerErrorHandler?: ListenerErrorHandler;
    #notifying = false;
    #pending = false;

    constructor(options?: SubscribableOptions) {
        this.#listenerErrorHandler = options?.onListenerError;
        // Bound once so `store.subscribe` can be passed directly as a detached callback.
        this.subscribe = this.subscribe.bind(this);
    }

    /**
     * Registers a listener notified on each state transition and returns an
     * idempotent unsubscribe function scoped to this subscription handle.
     */
    subscribe(listener: Listener): () => void {
        const previousCount = this.#listeners.get(listener) ?? 0;
        this.#listeners.set(listener, previousCount + 1);

        if (previousCount === 0) {
            try {
                this.onSubscribe();
            } catch (error) {
                const nextCount = (this.#listeners.get(listener) ?? 1) - 1;
                if (nextCount <= 0) {
                    this.#listeners.delete(listener);
                } else {
                    this.#listeners.set(listener, nextCount);
                }
                throw error;
            }
        }

        let active = true;

        return () => {
            if (!active) {
                return;
            }
            active = false;

            const currentCount = this.#listeners.get(listener);
            if (currentCount === undefined) {
                return;
            }

            if (currentCount <= 1) {
                this.#listeners.delete(listener);
                this.onUnsubscribe();
            } else {
                this.#listeners.set(listener, currentCount - 1);
            }
        };
    }

    /**
     * Indicates whether at least one observer (component, signal, or hook) is
     * currently subscribed. Used by `PlatformClient.invalidate()` to avoid
     * refetching inactive resources and by adapters to decide safe cancellation.
     */
    get hasObservers(): boolean {
        return this.#listeners.size > 0;
    }

    protected notify(): void {
        if (this.#notifying) {
            this.#pending = true;
            return;
        }

        this.#notifying = true;
        let rounds = 0;

        try {
            do {
                this.#pending = false;

                // Snapshot active listeners and isolate each call so one throwing observer
                // can never block sibling subscribers or abort state-setup callers like
                // `LoadingManager.start()`. Skip listeners detached mid-notification.
                for (const listener of Array.from(this.#listeners.keys())) {
                    if (!this.#listeners.has(listener)) {
                        continue;
                    }

                    try {
                        listener();
                    } catch (error) {
                        this.reportListenerError(error);
                    }
                }
            } while (this.#pending && ++rounds < MAX_NOTIFY_ROUNDS);

            if (this.#pending) {
                this.reportListenerError(
                    new RangeError(
                        `Subscribable exceeded ${MAX_NOTIFY_ROUNDS} re-entrant notification rounds; aborting to prevent an infinite loop.`,
                    ),
                );
            }
        } finally {
            this.#pending = false;
            this.#notifying = false;
        }
    }

    protected onSubscribe(): void {
        // Hook for subclasses that need lifecycle reactions when observers attach.
    }

    protected onUnsubscribe(): void {
        // Hook for subclasses that need cleanup when observers detach.
    }

    protected onListenerError(error: unknown): void {
        // Isolated and silent by default so faulty observers never destabilize
        // sibling subscribers or test/SSR runtimes; callers can wire telemetry
        // via `SubscribableOptions.onListenerError` or override this hook.
        this.#listenerErrorHandler?.(error);
    }

    private reportListenerError(error: unknown): void {
        try {
            this.onListenerError(error);
        } catch {
            // A faulty error-reporting hook must never break sibling notification isolation.
        }
    }
}
