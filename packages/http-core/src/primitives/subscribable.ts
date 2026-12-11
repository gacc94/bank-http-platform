export type Listener = () => void;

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
 * - Re-entrant `notify()` calls triggered synchronously inside a listener execute
 *   immediately in call-stack order; each notification snapshots its active keys and
 *   skips listeners removed mid-broadcast.
 */
export class Subscribable {
    readonly #listeners = new Map<Listener, number>();

    constructor() {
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
                try {
                    this.onListenerError(error);
                } catch {
                    // A faulty error-reporting hook must never break sibling notification isolation.
                }
            }
        }
    }

    protected onSubscribe(): void {
        // Hook for subclasses that need lifecycle reactions when observers attach.
    }

    protected onUnsubscribe(): void {
        // Hook for subclasses that need cleanup when observers detach.
    }

    protected onListenerError(_error: unknown): void {
        // Hook for subclasses that want to forward isolated observer errors to
        // logging or telemetry without breaking sibling notifications or SSR runtimes.
    }
}
