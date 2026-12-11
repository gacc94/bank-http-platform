import { describe, expect, it, vi } from 'vitest';

import { Subscribable } from '../../../src/index';

class TestSubscribable extends Subscribable {
    readonly onSubscribeSpy = vi.fn<() => void>();
    readonly onUnsubscribeSpy = vi.fn<() => void>();
    readonly onListenerErrorSpy = vi.fn<(error: unknown) => void>();

    trigger(): void {
        this.notify();
    }

    protected override onSubscribe(): void {
        this.onSubscribeSpy();
    }

    protected override onUnsubscribe(): void {
        this.onUnsubscribeSpy();
    }

    protected override onListenerError(error: unknown): void {
        this.onListenerErrorSpy(error);
        super.onListenerError(error);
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

    it('keeps onSubscribe and onUnsubscribe balanced when the same listener subscribes twice', () => {
        const store = new TestSubscribable();
        const sharedListener = vi.fn<() => void>();

        const unsubFirst = store.subscribe(sharedListener);
        const unsubSecond = store.subscribe(sharedListener);
        store.trigger();
        unsubFirst();
        unsubSecond();

        expect({
            listenerCalls: sharedListener.mock.calls.length,
            subscribedCalls: store.onSubscribeSpy.mock.calls.length,
            unsubscribedCalls: store.onUnsubscribeSpy.mock.calls.length,
            hasObservers: store.hasObservers,
        }).toEqual({
            listenerCalls: 1,
            subscribedCalls: 1,
            unsubscribedCalls: 1,
            hasObservers: false,
        });
    });

    it('keeps a duplicate listener active until every subscription handle unsubscribes', () => {
        const store = new TestSubscribable();
        const sharedListener = vi.fn<() => void>();
        const unsubFirst = store.subscribe(sharedListener);
        const unsubSecond = store.subscribe(sharedListener);

        unsubFirst();
        unsubFirst();
        store.trigger();
        const callsWhileSecondActive = sharedListener.mock.calls.length;
        const observersWhileSecondActive = store.hasObservers;
        unsubSecond();
        store.trigger();

        expect({
            callsWhileSecondActive,
            observersWhileSecondActive,
            totalCallsAfterSecondUnsub: sharedListener.mock.calls.length,
            observersAfterSecondUnsub: store.hasObservers,
        }).toEqual({
            callsWhileSecondActive: 1,
            observersWhileSecondActive: true,
            totalCallsAfterSecondUnsub: 1,
            observersAfterSecondUnsub: false,
        });
    });

    it('rolls back listener registration if onSubscribe throws an error', () => {
        const store = new TestSubscribable();
        const listener = vi.fn<() => void>();
        store.onSubscribeSpy.mockImplementationOnce(() => {
            throw new Error('subscribe hook failure');
        });

        let caught: unknown;
        try {
            store.subscribe(listener);
        } catch (error) {
            caught = error;
        }
        store.trigger();

        expect({
            message: caught instanceof Error ? caught.message : undefined,
            hasObservers: store.hasObservers,
            listenerCalls: listener.mock.calls.length,
        }).toEqual({
            message: 'subscribe hook failure',
            hasObservers: false,
            listenerCalls: 0,
        });
    });

    it('skips a listener that gets unsubscribed mid-notification by an earlier listener', () => {
        const store = new TestSubscribable();
        const second = vi.fn<() => void>();
        let unsubSecond: (() => void) | undefined;
        store.subscribe(() => {
            unsubSecond?.();
        });
        unsubSecond = store.subscribe(second);

        store.trigger();

        expect(second).toHaveBeenCalledTimes(0);
    });

    it('forwards throwing listener errors to onListenerError while still notifying sibling listeners', () => {
        const store = new TestSubscribable();
        const boom = new Error('broken observer');
        const healthyListener = vi.fn<() => void>();
        store.subscribe(() => {
            throw boom;
        });
        store.subscribe(healthyListener);

        store.trigger();

        expect({
            reportedError: store.onListenerErrorSpy.mock.calls[0]?.[0],
            healthyCalls: healthyListener.mock.calls.length,
        }).toEqual({
            reportedError: boom,
            healthyCalls: 1,
        });
    });

    it('keeps sibling listeners isolated even if onListenerError itself throws', () => {
        const store = new TestSubscribable();
        const healthyListener = vi.fn<() => void>();
        store.onListenerErrorSpy.mockImplementationOnce(() => {
            throw new Error('broken error reporter');
        });
        store.subscribe(() => {
            throw new Error('broken observer');
        });
        store.subscribe(healthyListener);

        store.trigger();

        expect(healthyListener).toHaveBeenCalledTimes(1);
    });

    it('coalesces re-entrant notify() calls into a subsequent iterative round without recursing into the active listener', () => {
        const store = new TestSubscribable();
        const events: string[] = [];
        let retriggered = false;
        store.subscribe(() => {
            events.push('A:start');
            if (!retriggered) {
                retriggered = true;
                store.trigger();
            }
            events.push('A:end');
        });
        store.subscribe(() => {
            events.push('B');
        });

        store.trigger();

        expect(events).toEqual(['A:start', 'A:end', 'B', 'A:start', 'A:end', 'B']);
    });

    it('aborts infinite re-entrant notify() loops at the safety round limit and reports a RangeError', () => {
        const store = new TestSubscribable();
        let shouldLoop = true;
        let invocations = 0;
        store.subscribe(() => {
            invocations += 1;
            if (shouldLoop) {
                store.trigger();
            }
        });

        store.trigger();
        shouldLoop = false;
        store.trigger();

        expect({
            invocationsAfterRecovery: invocations,
            reportedErrorIsRangeError: store.onListenerErrorSpy.mock.calls[0]?.[0] instanceof RangeError,
            reportedErrorsCount: store.onListenerErrorSpy.mock.calls.length,
        }).toEqual({
            invocationsAfterRecovery: 101,
            reportedErrorIsRangeError: true,
            reportedErrorsCount: 1,
        });
    });

    it('forwards observer exceptions to the constructor onListenerError option', () => {
        const reported = vi.fn<(error: unknown) => void>();
        const store = new TestSubscribable({ onListenerError: reported });
        const boom = new Error('telemetry target');
        store.subscribe(() => {
            throw boom;
        });

        store.trigger();

        expect(reported).toHaveBeenCalledWith(boom);
    });
});
