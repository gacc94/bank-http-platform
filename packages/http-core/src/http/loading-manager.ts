import { Subscribable, type ExternalStore } from '../primitives/subscribable';

export interface LoadingSnapshot {
    readonly isLoading: boolean;
    readonly pendingCount: number;
    readonly byKey: Readonly<Record<string, number>>;
}

/**
 * Read-only loading state contract exposed on `ApiClient.loading` so consumers
 * can observe global or per-key loading without mutating internal counters via
 * `start()`.
 */
export interface ReadonlyLoadingState extends ExternalStore<LoadingSnapshot> {
    isKeyLoading(key: string): boolean;
}

const INITIAL_SNAPSHOT: LoadingSnapshot = Object.freeze({
    isLoading: false,
    pendingCount: 0,
    byKey: Object.freeze(Object.create(null) as Record<string, number>),
});

/**
 * Reference-counted loading tracker supporting both global indicators (e.g. a
 * top progress bar) and route/key-scoped indicators without duplicating
 * `try/finally` state flags in consumers.
 *
 * Keeps a cached shallow-immutable `snapshot` reference (`Object.freeze`)
 * replaced only on state changes so external store subscribers relying on
 * `Object.is` equality never re-trigger unnecessarily.
 */
export class LoadingManager extends Subscribable implements ReadonlyLoadingState {
    private pendingCount = 0;
    private readonly keyCounts = new Map<string, number>();
    private snapshot: LoadingSnapshot = INITIAL_SNAPSHOT;

    readonly getSnapshot = (): LoadingSnapshot => this.snapshot;

    isKeyLoading(key: string): boolean {
        return (this.snapshot.byKey[key] ?? 0) > 0;
    }

    /** Returns a frozen read-only view that hides `start()` from external consumers. */
    asReadonly(): ReadonlyLoadingState {
        const readHasObservers = (): boolean => this.hasObservers;
        return Object.freeze({
            subscribe: this.subscribe,
            getSnapshot: this.getSnapshot,
            get hasObservers(): boolean {
                return readHasObservers();
            },
            isKeyLoading: (key: string): boolean => this.isKeyLoading(key),
        });
    }

    /**
     * Marks a request as active and returns an idempotent `stop` callback.
     * Concurrent requests increment `pendingCount`, ensuring `isLoading` stays
     * `true` until every overlapping request settles.
     */
    start(key?: string): () => void {
        let stopped = false;
        this.pendingCount += 1;

        if (key !== undefined) {
            this.keyCounts.set(key, (this.keyCounts.get(key) ?? 0) + 1);
        }

        this.commit();

        return () => {
            if (stopped) {
                return;
            }
            stopped = true;
            this.pendingCount = Math.max(0, this.pendingCount - 1);

            if (key !== undefined) {
                const next = (this.keyCounts.get(key) ?? 1) - 1;
                if (next <= 0) {
                    this.keyCounts.delete(key);
                } else {
                    this.keyCounts.set(key, next);
                }
            }

            this.commit();
        };
    }

    private commit(): void {
        // Null-prototype map avoids prototype collisions for keys like `__proto__` or `toString`.
        const byKey = Object.create(null) as Record<string, number>;
        for (const [k, count] of this.keyCounts) {
            byKey[k] = count;
        }

        this.snapshot = Object.freeze({
            isLoading: this.pendingCount > 0,
            pendingCount: this.pendingCount,
            byKey: Object.freeze(byKey),
        });

        this.notify();
    }
}
