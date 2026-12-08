import { describe, expect, it } from 'vitest';

import {
    hashResourceKey,
    matchesResourcePrefix,
    normalizeResourceKey,
} from '../../../src/index.js';

describe('normalizeResourceKey', () => {
    it('normalizes string routes into single-element tuples with canonical leading slash', () => {
        expect(normalizeResourceKey('accounts/')).toEqual(['/accounts']);
        expect(normalizeResourceKey('/accounts/123')).toEqual(['/accounts/123']);
    });

    it('normalizes the first string element of tuple keys while preserving remaining segments', () => {
        expect(normalizeResourceKey(['movements/', { page: 1 }])).toEqual([
            '/movements',
            { page: 1 },
        ]);
    });

    it('preserves tuple keys whose first segment is non-string', () => {
        expect(normalizeResourceKey([42, 'detail'])).toEqual([42, 'detail']);
    });
});

describe('hashResourceKey', () => {
    it('produces identical hashes for objects with different property insertion order', () => {
        const a = hashResourceKey(['/movements', { accountId: '1', page: 2 }]);
        const b = hashResourceKey(['movements/', { page: 2, accountId: '1' }]);

        expect(a).toBe(b);
    });

    it('omits undefined object properties so equivalent filter objects collide cleanly', () => {
        const a = hashResourceKey(['/movements', { page: 1, type: undefined }]);
        const b = hashResourceKey(['/movements', { page: 1 }]);

        expect(a).toBe(b);
    });

    it('serializes Date instances deterministically by ISO timestamp', () => {
        const dateA = new Date('2026-01-15T10:00:00.000Z');
        const dateB = new Date('2026-01-15T10:00:00.000Z');

        expect(hashResourceKey(['/movements', { from: dateA }])).toBe(
            hashResourceKey(['/movements', { from: dateB }]),
        );
    });
});

describe('matchesResourcePrefix', () => {
    it('matches exact route keys', () => {
        expect(
            matchesResourcePrefix(
                normalizeResourceKey('/movements'),
                normalizeResourceKey('/movements'),
            ),
        ).toBe(true);
    });

    it('matches nested REST subpaths under a route prefix', () => {
        expect(
            matchesResourcePrefix(
                normalizeResourceKey('/movements/42'),
                normalizeResourceKey('/movements'),
            ),
        ).toBe(true);
    });

    it('does not falsely match sibling routes sharing only a string prefix', () => {
        expect(
            matchesResourcePrefix(
                normalizeResourceKey('/movements-archive'),
                normalizeResourceKey('/movements'),
            ),
        ).toBe(false);
    });

    it('matches tuple keys sharing a leading route prefix', () => {
        expect(
            matchesResourcePrefix(
                normalizeResourceKey(['/movements', { type: 'DEBIT' }]),
                normalizeResourceKey('/movements'),
            ),
        ).toBe(true);
    });

    it('matches multi-segment tuple prefixes strictly by segment equality', () => {
        const candidate = normalizeResourceKey(['/movements', 'acc-1', { page: 1 }]);
        const matchingPrefix = normalizeResourceKey(['/movements', 'acc-1']);
        const nonMatchingPrefix = normalizeResourceKey(['/movements', 'acc-2']);

        expect(matchesResourcePrefix(candidate, matchingPrefix)).toBe(true);
        expect(matchesResourcePrefix(candidate, nonMatchingPrefix)).toBe(false);
    });

    it('returns false when prefix is empty or longer than candidate', () => {
        const candidate = normalizeResourceKey('/movements');
        expect(matchesResourcePrefix(candidate, [])).toBe(false);
        expect(matchesResourcePrefix(candidate, ['/movements', 'extra'])).toBe(false);
    });
});
