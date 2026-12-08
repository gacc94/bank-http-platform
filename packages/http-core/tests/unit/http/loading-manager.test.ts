import { describe, expect, it, vi } from 'vitest';

import { LoadingManager } from '../../../src/index';

describe('LoadingManager', () => {
    it('starts idle with a referentially stable snapshot', () => {
        const manager = new LoadingManager();
        const first = manager.getSnapshot();
        const second = manager.getSnapshot();

        expect(first).toEqual({ isLoading: false, pendingCount: 0, byKey: {} });
        expect(Object.is(first, second)).toBe(true);
    });

    it('transitions to loading when a request starts and back to idle when it stops', () => {
        const manager = new LoadingManager();
        const stop = manager.start('/accounts');

        expect(manager.getSnapshot().isLoading).toBe(true);
        expect(manager.getSnapshot().pendingCount).toBe(1);
        expect(manager.isKeyLoading('/accounts')).toBe(true);

        stop();

        expect(manager.getSnapshot().isLoading).toBe(false);
        expect(manager.getSnapshot().pendingCount).toBe(0);
        expect(manager.isKeyLoading('/accounts')).toBe(false);
    });

    it('keeps global isLoading true while overlapping requests are still pending', () => {
        const manager = new LoadingManager();
        const stopAccounts = manager.start('/accounts');
        const stopMovements = manager.start('/movements');

        expect(manager.getSnapshot().pendingCount).toBe(2);

        stopAccounts();

        expect(manager.getSnapshot().isLoading).toBe(true);
        expect(manager.getSnapshot().pendingCount).toBe(1);
        expect(manager.isKeyLoading('/accounts')).toBe(false);
        expect(manager.isKeyLoading('/movements')).toBe(true);

        stopMovements();

        expect(manager.getSnapshot().isLoading).toBe(false);
        expect(manager.getSnapshot().pendingCount).toBe(0);
    });

    it('counts multiple concurrent requests sharing the same key independently', () => {
        const manager = new LoadingManager();
        const stopFirst = manager.start('/accounts');
        const stopSecond = manager.start('/accounts');

        expect(manager.getSnapshot().byKey['/accounts']).toBe(2);

        stopFirst();

        expect(manager.isKeyLoading('/accounts')).toBe(true);
        expect(manager.getSnapshot().byKey['/accounts']).toBe(1);

        stopSecond();

        expect(manager.isKeyLoading('/accounts')).toBe(false);
        expect(manager.getSnapshot().byKey['/accounts']).toBeUndefined();
    });

    it('treats duplicate stop() calls as idempotent without underflowing counters', () => {
        const manager = new LoadingManager();
        const stopFirst = manager.start('/accounts');
        const stopSecond = manager.start('/movements');

        stopFirst();
        stopFirst();

        expect(manager.getSnapshot().pendingCount).toBe(1);
        expect(manager.isKeyLoading('/movements')).toBe(true);

        stopSecond();
    });

    it('tracks special Object.prototype keys like __proto__ and toString safely', () => {
        const manager = new LoadingManager();

        expect(manager.isKeyLoading('toString')).toBe(false);
        expect(manager.isKeyLoading('__proto__')).toBe(false);

        const stopProto = manager.start('__proto__');
        expect(manager.isKeyLoading('__proto__')).toBe(true);
        expect(manager.getSnapshot().byKey['__proto__']).toBe(1);

        stopProto();
        expect(manager.isKeyLoading('__proto__')).toBe(false);
        expect(manager.getSnapshot().byKey['__proto__']).toBeUndefined();
    });

    it('tracks an explicit empty string key and allows global-only tracking when key is undefined', () => {
        const manager = new LoadingManager();

        const stopEmpty = manager.start('');
        expect(manager.isKeyLoading('')).toBe(true);
        expect(manager.getSnapshot().byKey['']).toBe(1);
        stopEmpty();
        expect(manager.isKeyLoading('')).toBe(false);

        const stopGlobal = manager.start();
        expect(manager.getSnapshot().isLoading).toBe(true);
        expect(manager.getSnapshot().byKey).toEqual({});
        stopGlobal();
        expect(manager.getSnapshot().isLoading).toBe(false);
    });

    it('notifies subscribers on each transition and stops notifying after unsubscribe', () => {
        const manager = new LoadingManager();
        const listener = vi.fn<() => void>();
        const unsubscribe = manager.subscribe(listener);

        const stop = manager.start('/accounts');
        stop();

        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
        const stopAfter = manager.start('/accounts');
        stopAfter();

        expect(listener).toHaveBeenCalledTimes(2);
    });
});
