import { describe, expect, it, vi } from 'vitest';

import { combineAbortSignals } from '../../../src/utils/abort';

describe('combineAbortSignals', () => {
    it('returns the same signal directly when both inputs are identical', () => {
        const controller = new AbortController();

        const combined = combineAbortSignals(controller.signal, controller.signal);

        expect(combined.signal).toBe(controller.signal);
    });

    it('aborts the combined signal when either source aborts', () => {
        const primary = new AbortController();
        const secondary = new AbortController();

        const combined = combineAbortSignals(primary.signal, secondary.signal);
        secondary.abort('cancelled');

        expect(combined.signal.aborted).toBe(true);
    });

    it('removes fallback listeners cleanly on cleanup() when AbortSignal.any is unavailable', () => {
        const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
        Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
        try {
            const primary = new AbortController();
            const secondary = new AbortController();
            const removePrimary = vi.spyOn(primary.signal, 'removeEventListener');
            const removeSecondary = vi.spyOn(secondary.signal, 'removeEventListener');

            const combined = combineAbortSignals(primary.signal, secondary.signal);
            combined.cleanup();

            expect({
                removedPrimary: removePrimary.mock.calls.length,
                removedSecondary: removeSecondary.mock.calls.length,
            }).toEqual({
                removedPrimary: 1,
                removedSecondary: 1,
            });
        } finally {
            if (anyDescriptor) {
                Object.defineProperty(AbortSignal, 'any', anyDescriptor);
            }
        }
    });
});
