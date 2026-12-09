import { describe, expect, it, vi } from 'vitest';

import { Subscribable } from '../../../src/index';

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
    it('starts without observers before any listener subscribes', () => {
        const store = new TestSubscribable();

        const hasObservers = store.hasObservers;

        expect(hasObservers).toBe(false);
    });

    it('reports hasObservers as true while at least one listener is attached', () => {
        const store = new TestSubscribable();

        store.subscribe(() => {});

        expect(store.hasObservers).toBe(true);
    });

    it('reports hasObservers as false once the last listener unsubscribes', () => {
        const store = new TestSubscribable();
        const unsubscribe = store.subscribe(() => {});

        unsubscribe();

        expect(store.hasObservers).toBe(false);
    });

    it('notifies all registered listeners when triggered', () => {
        const store = new TestSubscribable();
        const first = vi.fn<() => void>();
        const second = vi.fn<() => void>();
        store.subscribe(first);
        store.subscribe(second);

        store.trigger();

        expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
    });

    it('stops notifying a listener after its unsubscribe function runs', () => {
        const store = new TestSubscribable();
        const first = vi.fn<() => void>();
        const second = vi.fn<() => void>();
        const unsubFirst = store.subscribe(first);
        store.subscribe(second);

        unsubFirst();
        store.trigger();

        expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    });

    it('invokes onSubscribe once and keeps onUnsubscribe idempotent on repeated unsubscribe calls', () => {
        const store = new TestSubscribable();
        const unsubscribe = store.subscribe(() => {});

        unsubscribe();
        unsubscribe();

        expect({
            subscribedCalls: store.onSubscribeSpy.mock.calls.length,
            unsubscribedCalls: store.onUnsubscribeSpy.mock.calls.length,
        }).toEqual({
            subscribedCalls: 1,
            unsubscribedCalls: 1,
        });
    });

    it('isolates exceptions thrown by one listener so remaining subscribers still run', () => {
        const store = new TestSubscribable();
        const healthyListener = vi.fn<() => void>();
        store.subscribe(() => {
            throw new Error('broken observer');
        });
        store.subscribe(healthyListener);

        store.trigger();

        expect(healthyListener).toHaveBeenCalledTimes(1);
    });

    it('allows passing subscribe as an unbound callback without losing this context', () => {
        const store = new TestSubscribable();
        const { subscribe } = store;
        const listener = vi.fn<() => void>();

        const unsubscribe = subscribe(listener);
        store.trigger();
        unsubscribe();

        expect(listener).toHaveBeenCalledTimes(1);
    });
});
