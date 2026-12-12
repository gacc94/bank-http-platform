import { describe, expect, it } from 'vitest';

import { isValidTimerMs } from '../../../src/index';

describe('isValidTimerMs', () => {
    it.each([1, 100, 300_000, 2_147_483_647])('returns true for safe positive timeout %s', (ms) => {
        const result = isValidTimerMs(ms);

        expect(result).toBe(true);
    });

    it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648])(
        'returns false for unsafe or disabled timeout %s',
        (ms) => {
            const result = isValidTimerMs(ms);

            expect(result).toBe(false);
        },
    );
});
