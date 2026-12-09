import { describe, expect, it } from 'vitest';

import {
    deriveResourceKeyFromRequest,
    deriveResourceKeyFromUrl,
    hashResourceKey,
    isResourceRequest,
    matchesResourcePrefix,
    normalizeResourceKey,
} from '../../../src/index';

describe('normalizeResourceKey', () => {
    it('normalizes string routes into single-element tuples with canonical leading slash', () => {
        expect(normalizeResourceKey('accounts/')).toEqual(['/accounts']);
        expect(normalizeResourceKey('/accounts/123')).toEqual(['/accounts/123']);
    });

    it('normalizes the first string element of tuple keys while preserving remaining segments', () => {
        expect(normalizeResourceKey(['movements/', { page: 1 }])).toEqual(['/movements', { page: 1 }]);
    });

    it('preserves tuple keys whose first segment is non-string', () => {
        expect(normalizeResourceKey([42, 'detail'])).toEqual([42, 'detail']);
    });

    it('snapshots nested objects, arrays, and Dates so later caller mutations do not alter the normalized key', () => {
        const filter = { tags: ['vip'], since: new Date('2026-01-15T10:00:00.000Z') };
        const normalized = normalizeResourceKey(['/movements', filter]);

        filter.tags.push('mutated');
        filter.since.setUTCFullYear(2030);

        expect(normalized).toEqual(['/movements', { tags: ['vip'], since: new Date('2026-01-15T10:00:00.000Z') }]);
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

        expect(hashResourceKey(['/movements', { from: dateA }])).toBe(hashResourceKey(['/movements', { from: dateB }]));
    });

    it('distinguishes non-finite numbers from null and string literals to prevent cache collisions', () => {
        const withNull = hashResourceKey(['/movements', { page: null }]);
        const withNaN = hashResourceKey(['/movements', { page: Number.NaN }]);
        const withNaNString = hashResourceKey(['/movements', { page: 'NaN' }]);
        const withInfinity = hashResourceKey(['/movements', { page: Number.POSITIVE_INFINITY }]);
        const withNegInfinity = hashResourceKey(['/movements', { page: Number.NEGATIVE_INFINITY }]);

        const uniqueHashes = new Set([withNull, withNaN, withNaNString, withInfinity, withNegInfinity]);
        expect(uniqueHashes.size).toBe(5);
    });

    it('distinguishes Date, Map, Set, and RegExp segments from strings and plain objects', () => {
        const iso = '2026-01-15T10:00:00.000Z';
        const dateHash = hashResourceKey(['/movements', new Date(iso)]);
        const isoStringHash = hashResourceKey(['/movements', iso]);
        const invalidDateHash = hashResourceKey(['/movements', new Date('invalid')]);
        const emptyObjectHash = hashResourceKey(['/movements', {}]);
        const emptyMapHash = hashResourceKey(['/movements', new Map()]);
        const emptySetHash = hashResourceKey(['/movements', new Set()]);
        const regexHash = hashResourceKey(['/movements', /abc/i]);

        const uniqueHashes = new Set([
            dateHash,
            isoStringHash,
            invalidDateHash,
            emptyObjectHash,
            emptyMapHash,
            emptySetHash,
            regexHash,
        ]);
        expect(uniqueHashes.size).toBe(7);
    });

    it('hashes Map and Set entries deterministically regardless of insertion order and snapshots them against mutation', () => {
        const mapA = new Map<string, number>([
            ['a', 1],
            ['b', 2],
        ]);
        const mapB = new Map<string, number>([
            ['b', 2],
            ['a', 1],
        ]);
        const setA = new Set(['PEN', 'USD']);
        const setB = new Set(['USD', 'PEN']);

        expect(hashResourceKey(['/movements', mapA])).toBe(hashResourceKey(['/movements', mapB]));
        expect(hashResourceKey(['/movements', setA])).toBe(hashResourceKey(['/movements', setB]));

        const normalized = normalizeResourceKey(['/movements', mapA, setA, /acc/g]);
        mapA.set('c', 3);
        setA.add('EUR');

        expect(normalized[1]).toEqual(mapB);
        expect(normalized[2]).toEqual(setB);
        expect(normalized[3]).toEqual(/acc/g);
    });

    it('distinguishes URLSearchParams and bigint segments from plain objects and strings', () => {
        const paramsA = new URLSearchParams('type=DEBIT&page=1');
        const paramsB = new URLSearchParams('page=1&type=DEBIT');
        const emptyParams = new URLSearchParams();

        expect(hashResourceKey(['/movements', paramsA])).toBe(hashResourceKey(['/movements', paramsB]));
        expect(hashResourceKey(['/movements', emptyParams])).not.toBe(hashResourceKey(['/movements', {}]));
        expect(hashResourceKey(['/movements', 42n])).not.toBe(hashResourceKey(['/movements', '42']));
        expect(hashResourceKey(['/movements', 42n])).not.toBe(hashResourceKey(['/movements', 42]));

        const normalized = normalizeResourceKey(['/movements', paramsA]);
        paramsA.set('page', '99');
        expect((normalized[1] as URLSearchParams).get('page')).toBe('1');
    });

    it('preserves relative order for repeated URLSearchParams keys while normalizing distinct key order', () => {
        const orderA = new URLSearchParams('tag=debit&tag=credit&page=1');
        const orderB = new URLSearchParams('page=1&tag=debit&tag=credit');
        const reversed = new URLSearchParams('page=1&tag=credit&tag=debit');

        expect(hashResourceKey(['/movements', orderA])).toBe(hashResourceKey(['/movements', orderB]));
        expect(hashResourceKey(['/movements', orderA])).not.toBe(hashResourceKey(['/movements', reversed]));
    });

    it('allows shared non-cyclic object references inside the same tuple key', () => {
        const shared = { currency: 'PEN' };

        expect(hashResourceKey(['/movements', shared, shared])).toBe(
            hashResourceKey(['/movements', { currency: 'PEN' }, { currency: 'PEN' }]),
        );
    });

    it('rejects circular references with TypeError instead of overflowing the stack', () => {
        const cyclic: Record<string, unknown> = { page: 1 };
        cyclic['self'] = cyclic;

        expect(() => normalizeResourceKey(['/movements', cyclic])).toThrow(TypeError);
        expect(() => hashResourceKey(['/movements', cyclic])).toThrow('circular');
    });

    it('rejects functions, symbols, and unsupported class instances with TypeError instead of colliding', () => {
        class CustomFilter {
            readonly page = 1;
        }

        expect(() => hashResourceKey(['/movements', () => 'a'])).toThrow(TypeError);
        expect(() => hashResourceKey(['/movements', Symbol('key')])).toThrow(TypeError);
        expect(() => hashResourceKey(['/movements', { [Symbol('tag')]: 'vip' }])).toThrow(TypeError);
        expect(() => hashResourceKey(['/movements', new CustomFilter()])).toThrow(TypeError);
        expect(() => hashResourceKey(['/movements', new WeakMap()])).toThrow(TypeError);
    });

    it('distinguishes sparse arrays with holes from empty arrays and explicit undefined entries', () => {
        const sparseOne: unknown[] = [];
        sparseOne.length = 1;
        const sparseTwo: unknown[] = [];
        sparseTwo.length = 2;

        const empty = hashResourceKey(['/movements', []]);
        const sparseOneHash = hashResourceKey(['/movements', sparseOne]);
        const sparseTwoHash = hashResourceKey(['/movements', sparseTwo]);
        const explicitUndefined = hashResourceKey(['/movements', [undefined]]);

        expect(new Set([empty, sparseOneHash, sparseTwoHash, explicitUndefined]).size).toBe(4);
    });

    it('distinguishes undefined tuple segments from null', () => {
        expect(hashResourceKey(['/movements', undefined])).not.toBe(hashResourceKey(['/movements', null]));
    });
});

describe('matchesResourcePrefix', () => {
    it('matches exact route keys', () => {
        expect(matchesResourcePrefix(normalizeResourceKey('/movements'), normalizeResourceKey('/movements'))).toBe(
            true,
        );
    });

    it('matches nested REST subpaths under a route prefix', () => {
        expect(matchesResourcePrefix(normalizeResourceKey('/movements/42'), normalizeResourceKey('/movements'))).toBe(
            true,
        );
    });

    it('does not falsely match sibling routes sharing only a string prefix', () => {
        expect(
            matchesResourcePrefix(normalizeResourceKey('/movements-archive'), normalizeResourceKey('/movements')),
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

describe('deriveResourceKeyFromUrl', () => {
    it('keeps plain relative paths as string keys and strips empty query/hash suffixes', () => {
        expect(deriveResourceKeyFromUrl('/accounts')).toBe('/accounts');
        expect(deriveResourceKeyFromUrl('/accounts?')).toBe('/accounts');
        expect(deriveResourceKeyFromUrl('/accounts#summary')).toBe('/accounts');
    });

    it('preserves query strings via URLSearchParams so distinct filters never collide', () => {
        const activeHash = hashResourceKey(deriveResourceKeyFromUrl('/accounts?status=active'));
        const blockedHash = hashResourceKey(deriveResourceKeyFromUrl('/accounts?status=blocked'));
        const reorderedHash = hashResourceKey(deriveResourceKeyFromUrl('/accounts?page=1&status=active#top'));
        const sameParamsHash = hashResourceKey(deriveResourceKeyFromUrl('/accounts?status=active&page=1'));

        expect(activeHash).not.toBe(blockedHash);
        expect(reorderedHash).toBe(sameParamsHash);
    });

    it('preserves origin and query parameters for absolute URLs without cross-origin collisions', () => {
        const originA = deriveResourceKeyFromUrl('https://a.bank.local/accounts?status=active');
        const originB = deriveResourceKeyFromUrl('https://b.bank.local/accounts?status=active');

        expect(hashResourceKey(originA)).not.toBe(hashResourceKey(originB));
        expect(matchesResourcePrefix(normalizeResourceKey(originA), normalizeResourceKey('/accounts'))).toBe(true);
    });

    it('keeps the canonical path as segment 0 so prefix invalidation refreshes filtered URLs', () => {
        const derived = deriveResourceKeyFromUrl('/accounts?status=active');

        expect(matchesResourcePrefix(normalizeResourceKey(derived), normalizeResourceKey('/accounts'))).toBe(true);
    });
});

describe('isResourceRequest & deriveResourceKeyFromRequest', () => {
    it('distinguishes ResourceRequest objects from string and tuple ResourceKeys', () => {
        expect(isResourceRequest({ url: '/accounts' })).toBe(true);
        expect(isResourceRequest('/accounts')).toBe(false);
        expect(isResourceRequest(['/accounts', { page: 1 }])).toBe(false);
        expect(isResourceRequest(null)).toBe(false);
    });

    it('hashes equivalent URL query strings and ResourceRequest params to the same cache key', () => {
        const fromUrl = deriveResourceKeyFromUrl('/accounts?status=active&page=1');
        const fromRequest = deriveResourceKeyFromRequest({
            url: '/accounts',
            params: { page: 1, status: 'active', ignored: undefined },
        });

        expect(hashResourceKey(fromRequest)).toBe(hashResourceKey(fromUrl));
        expect(matchesResourcePrefix(normalizeResourceKey(fromRequest), normalizeResourceKey('/accounts'))).toBe(true);
    });

    it('isolates distinct methods, bodies, and case-insensitive headers while keeping segment 0 as path', () => {
        const getKey = deriveResourceKeyFromRequest({ url: '/movements/search' });
        const postA = deriveResourceKeyFromRequest({
            url: '/movements/search',
            method: 'POST',
            body: { min: 100 },
            headers: { 'Accept-Language': 'es' },
        });
        const postASameHeaderCase = deriveResourceKeyFromRequest({
            url: '/movements/search',
            method: 'POST',
            body: { min: 100 },
            headers: { 'accept-language': 'es' },
        });
        const postB = deriveResourceKeyFromRequest({
            url: '/movements/search',
            method: 'POST',
            body: { min: 200 },
        });

        expect(hashResourceKey(postA)).toBe(hashResourceKey(postASameHeaderCase));
        expect(new Set([hashResourceKey(getKey), hashResourceKey(postA), hashResourceKey(postB)]).size).toBe(3);
        expect(matchesResourcePrefix(normalizeResourceKey(postA), normalizeResourceKey('/movements'))).toBe(true);
    });
});
