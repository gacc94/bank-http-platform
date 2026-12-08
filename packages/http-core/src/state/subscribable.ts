export type Listener = () => void;

/**
 * Minimal framework-agnostic Observer primitive powering every reactive piece in
 * `@bank/http-core` (`LoadingManager`, `Resource`, `Mutation`).
 *
 * Uses a Push/Pull (External Store) model: `notify()` signals *that* state changed
 * without pushing payloads, and subscribers pull an immutable snapshot via
 * `getSnapshot()`. This contract maps 1:1 to React's `useSyncExternalStore`,
 * Angular Signals (`signal` + `DestroyRef`), and Vue refs without coupling the
 * core to any UI library.
 */
export class Subscribable {
    protected readonly listeners = new Set<Listener>();

    constructor() {
        // Bound once so `store.subscribe` can be passed directly as a callback
        // (e.g. `useSyncExternalStore(resource.subscribe, resource.getSnapshot)`).
        this.subscribe = this.subscribe.bind(this);
    }

    /**
     * Registers a listener notified on each state transition and returns an
     * idempotent unsubscribe function.
     */
    subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        this.onSubscribe();

        return () => {
            if (this.listeners.delete(listener)) {
                this.onUnsubscribe();
            }
        };
    }

    /**
     * Indicates whether at least one observer (component, signal, or hook) is
     * currently subscribed. Used by `PlatformClient.invalidate()` to avoid
     * refetching inactive resources and by adapters to decide safe cancellation.
     */
    get hasObservers(): boolean {
        return this.listeners.size > 0;
    }

    protected notify(): void {
        // Snapshot the listener set and isolate each call so one throwing observer
        // can never block sibling subscribers or abort state-setup callers like
        // `LoadingManager.start()`.
        for (const listener of Array.from(this.listeners)) {
            try {
                listener();
            } catch {
                // Observer errors are isolated from core state transitions.
            }
        }
    }

    protected onSubscribe(): void {
        // Hook for subclasses that need lifecycle reactions when observers attach.
    }

    protected onUnsubscribe(): void {
        // Hook for subclasses that need cleanup when observers detach.
    }
}
