import { describe, expect, it, vi } from 'vitest';

import { Subscribable } from '../../../src/index.js';

class TestSubscribable extends Subscribable {
    readonly onSubscribeSpy = vi.fn<() => void>();
    readonly onUnsubscribeSpy = vi.fn<() => void>();

    trigger(): void {
        this.notify();
    }

    protected override onSubscribe(): void {
        this.onSubscribeSpy();
    }

    protected override onUnsubscribe(): void {
        this.onUnsubscribeSpy();
    }
}

describe('Subscribable', () => {
    it('reports hasObservers accurately as listeners attach and detach', () => {
        const store = new TestSubscribable();
        expect(store.hasObservers).toBe(false);

        const unsubscribe = store.subscribe(() => {});
        expect(store.hasObservers).toBe(true);

        unsubscribe();
        expect(store.hasObservers).toBe(false);
    });

    it('notifies all registered listeners and ignores unsubscribed ones', () => {
        const store = new TestSubscribable();
        const first = vi.fn<() => void>();
        const second = vi.fn<() => void>();

        const unsubFirst = store.subscribe(first);
        store.subscribe(second);

        store.trigger();
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);

        unsubFirst();
        store.trigger();
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(2);
    });

    it('invokes onSubscribe and onUnsubscribe hooks with idempotent unsubscribe', () => {
        const store = new TestSubscribable();
        const unsubscribe = store.subscribe(() => {});

        expect(store.onSubscribeSpy).toHaveBeenCalledTimes(1);

        unsubscribe();
        unsubscribe();

        expect(store.onUnsubscribeSpy).toHaveBeenCalledTimes(1);
    });

    it('isolates exceptions thrown by one listener so remaining subscribers still run', () => {
        const store = new TestSubscribable();
        const healthyListener = vi.fn<() => void>();

        store.subscribe(() => {
            throw new Error('broken observer');
        });
        store.subscribe(healthyListener);

        expect(() => store.trigger()).not.toThrow();
        expect(healthyListener).toHaveBeenCalledTimes(1);
    });

    it('allows passing subscribe as an unbound callback without losing this context', () => {
        const store = new TestSubscribable();
        const { subscribe } = store;
        const listener = vi.fn<() => void>();

        const unsubscribe = subscribe(listener);
        store.trigger();

        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
    });
});
