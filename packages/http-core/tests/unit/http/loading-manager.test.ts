import { describe, expect, it, vi } from 'vitest';

import { LoadingManager } from '../../../src/index';

describe('LoadingManager', () => {
    it('starts idle with an empty snapshot', () => {
        const manager = new LoadingManager();

        const snapshot = manager.getSnapshot();

        expect(snapshot).toEqual({ isLoading: false, pendingCount: 0, byKey: {} });
    });

    it('returns a referentially stable snapshot when state has not changed', () => {
        const manager = new LoadingManager();

        const first = manager.getSnapshot();
        const second = manager.getSnapshot();

        expect(Object.is(first, second)).toBe(true);
    });

    it('transitions to active loading state when a keyed request starts', () => {
        const manager = new LoadingManager();

        manager.start('/accounts');

        expect({
            snapshot: manager.getSnapshot(),
            keyLoading: manager.isKeyLoading('/accounts'),
        }).toEqual({
            snapshot: { isLoading: true, pendingCount: 1, byKey: { '/accounts': 1 } },
            keyLoading: true,
        });
    });

    it('returns to idle state once the active request stops', () => {
        const manager = new LoadingManager();
        const stop = manager.start('/accounts');

        stop();

        expect({
            snapshot: manager.getSnapshot(),
            keyLoading: manager.isKeyLoading('/accounts'),
        }).toEqual({
            snapshot: { isLoading: false, pendingCount: 0, byKey: {} },
            keyLoading: false,
        });
    });

    it('keeps global isLoading true while another overlapping request is still pending', () => {
        const manager = new LoadingManager();
        const stopAccounts = manager.start('/accounts');
        manager.start('/movements');

        stopAccounts();

        expect({
            snapshot: manager.getSnapshot(),
            accountsLoading: manager.isKeyLoading('/accounts'),
            movementsLoading: manager.isKeyLoading('/movements'),
        }).toEqual({
            snapshot: { isLoading: true, pendingCount: 1, byKey: { '/movements': 1 } },
            accountsLoading: false,
            movementsLoading: true,
        });
    });

    it('counts multiple concurrent requests sharing the same key independently', () => {
        const manager = new LoadingManager();
        const stopFirst = manager.start('/accounts');
        manager.start('/accounts');

        stopFirst();

        expect({
            snapshot: manager.getSnapshot(),
            keyLoading: manager.isKeyLoading('/accounts'),
        }).toEqual({
            snapshot: { isLoading: true, pendingCount: 1, byKey: { '/accounts': 1 } },
            keyLoading: true,
        });
    });

    it('clears the key entry once all concurrent requests sharing that key finish', () => {
        const manager = new LoadingManager();
        const stopFirst = manager.start('/accounts');
        const stopSecond = manager.start('/accounts');

        stopFirst();
        stopSecond();

        expect({
            snapshot: manager.getSnapshot(),
            keyLoading: manager.isKeyLoading('/accounts'),
        }).toEqual({
            snapshot: { isLoading: false, pendingCount: 0, byKey: {} },
            keyLoading: false,
        });
    });

    it('treats duplicate stop() calls as idempotent without underflowing counters', () => {
        const manager = new LoadingManager();
        const stopFirst = manager.start('/accounts');
        manager.start('/movements');

        stopFirst();
        stopFirst();

        expect({
            pendingCount: manager.getSnapshot().pendingCount,
            movementsLoading: manager.isKeyLoading('/movements'),
        }).toEqual({
            pendingCount: 1,
            movementsLoading: true,
        });
    });

    it('reports Object.prototype keys like __proto__ and toString as inactive before tracking', () => {
        const manager = new LoadingManager();

        const states = {
            toString: manager.isKeyLoading('toString'),
            proto: manager.isKeyLoading('__proto__'),
        };

        expect(states).toEqual({ toString: false, proto: false });
    });

    it('tracks and cleans up the __proto__ key safely without prototype pollution', () => {
        const manager = new LoadingManager();

        const stopProto = manager.start('__proto__');
        const whileActive = {
            keyLoading: manager.isKeyLoading('__proto__'),
            count: manager.getSnapshot().byKey['__proto__'],
        };
        stopProto();
        const afterStop = {
            keyLoading: manager.isKeyLoading('__proto__'),
            count: manager.getSnapshot().byKey['__proto__'],
        };

        expect({ whileActive, afterStop }).toEqual({
            whileActive: { keyLoading: true, count: 1 },
            afterStop: { keyLoading: false, count: undefined },
        });
    });

    it('tracks an explicit empty string key accurately', () => {
        const manager = new LoadingManager();

        const stopEmpty = manager.start('');
        const activeState = {
            keyLoading: manager.isKeyLoading(''),
            count: manager.getSnapshot().byKey[''],
        };
        stopEmpty();

        expect({ activeState, afterStop: manager.isKeyLoading('') }).toEqual({
            activeState: { keyLoading: true, count: 1 },
            afterStop: false,
        });
    });

    it('allows global-only tracking when no key is provided', () => {
        const manager = new LoadingManager();

        manager.start();

        expect(manager.getSnapshot()).toEqual({
            isLoading: true,
            pendingCount: 1,
            byKey: {},
        });
    });

    it('notifies subscribers on each start and stop transition', () => {
        const manager = new LoadingManager();
        const listener = vi.fn<() => void>();
        manager.subscribe(listener);

        const stop = manager.start('/accounts');
        stop();

        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('stops notifying subscribers after unsubscribe is invoked', () => {
        const manager = new LoadingManager();
        const listener = vi.fn<() => void>();
        const unsubscribe = manager.subscribe(listener);

        unsubscribe();
        const stop = manager.start('/accounts');
        stop();

        expect(listener).not.toHaveBeenCalled();
    });
});
