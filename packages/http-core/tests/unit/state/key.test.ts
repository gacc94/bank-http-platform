import { describe, expect, it } from 'vitest';

import {
    deriveResourceKeyFromRequest,
    deriveResourceKeyFromUrl,
    hashResourceInput,
    hashResourceKey,
    isInactiveResourceInput,
    isResourceRequest,
    matchesResourcePrefix,
    normalizeResourceKey,
} from '../../../src/index';

describe('normalizeResourceKey', () => {
    it.each([
        ['accounts/', ['/accounts']],
        ['/accounts/123', ['/accounts/123']],
    ])('normalizes string route %s into canonical single-element tuple %j', (route, expected) => {
        const normalized = normalizeResourceKey(route);

        expect(normalized).toEqual(expected);
    });

    it('normalizes the first string element of tuple keys while preserving remaining segments', () => {
        const key = ['movements/', { page: 1 }] as const;

        const normalized = normalizeResourceKey(key);

        expect(normalized).toEqual(['/movements', { page: 1 }]);
    });

    it('preserves tuple keys whose first segment is non-string', () => {
        const key = [42, 'detail'] as const;

        const normalized = normalizeResourceKey(key);

        expect(normalized).toEqual([42, 'detail']);
    });

    it('snapshots nested objects, arrays, and Dates so later caller mutations do not alter the normalized key', () => {
        const filter = { tags: ['vip'], since: new Date('2026-01-15T10:00:00.000Z') };

        const normalized = normalizeResourceKey(['/movements', filter]);
        filter.tags.push('mutated');
        filter.since.setUTCFullYear(2030);

        expect(normalized).toEqual(['/movements', { tags: ['vip'], since: new Date('2026-01-15T10:00:00.000Z') }]);
    });

    it('snapshots Map, Set, and RegExp segments against subsequent caller mutations', () => {
        const map = new Map<string, number>([
            ['a', 1],
            ['b', 2],
        ]);
        const set = new Set(['PEN', 'USD']);

        const normalized = normalizeResourceKey(['/movements', map, set, /acc/g]);
        map.set('c', 3);
        set.add('EUR');

        expect([normalized[1], normalized[2], normalized[3]]).toEqual([
            new Map([
                ['a', 1],
                ['b', 2],
            ]),
            new Set(['PEN', 'USD']),
            /acc/g,
        ]);
    });

    it('snapshots URLSearchParams segments against subsequent caller mutations', () => {
        const params = new URLSearchParams('type=DEBIT&page=1');

        const normalized = normalizeResourceKey(['/movements', params]);
        params.set('page', '99');

        expect((normalized[1] as URLSearchParams).get('page')).toBe('1');
    });

    it('rejects circular references with TypeError instead of overflowing the stack', () => {
        const cyclic: Record<string, unknown> = { page: 1 };
        cyclic['self'] = cyclic;

        const act = () => normalizeResourceKey(['/movements', cyclic]);

        expect(act).toThrow(TypeError);
    });
});

describe('hashResourceKey', () => {
    it('produces identical hashes for objects with different property insertion order', () => {
        const keyA = ['/movements', { accountId: '1', page: 2 }] as const;
        const keyB = ['movements/', { page: 2, accountId: '1' }] as const;

        const [hashA, hashB] = [hashResourceKey(keyA), hashResourceKey(keyB)];

        expect(hashA).toBe(hashB);
    });

    it('omits undefined object properties so equivalent filter objects collide cleanly', () => {
        const keyA = ['/movements', { page: 1, type: undefined }] as const;
        const keyB = ['/movements', { page: 1 }] as const;

        const [hashA, hashB] = [hashResourceKey(keyA), hashResourceKey(keyB)];

        expect(hashA).toBe(hashB);
    });

    it('serializes Date instances deterministically by ISO timestamp', () => {
        const dateA = new Date('2026-01-15T10:00:00.000Z');
        const dateB = new Date('2026-01-15T10:00:00.000Z');

        const [hashA, hashB] = [
            hashResourceKey(['/movements', { from: dateA }]),
            hashResourceKey(['/movements', { from: dateB }]),
        ];

        expect(hashA).toBe(hashB);
    });

    it('distinguishes non-finite numbers from null and string literals to prevent cache collisions', () => {
        const variants = [null, Number.NaN, 'NaN', Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

        const uniqueHashes = new Set(variants.map((page) => hashResourceKey(['/movements', { page }])));

        expect(uniqueHashes.size).toBe(5);
    });

    it('distinguishes Date, Map, Set, and RegExp segments from strings and plain objects', () => {
        const iso = '2026-01-15T10:00:00.000Z';
        const segments = [new Date(iso), iso, new Date('invalid'), {}, new Map(), new Set(), /abc/i];

        const uniqueHashes = new Set(segments.map((segment) => hashResourceKey(['/movements', segment])));

        expect(uniqueHashes.size).toBe(7);
    });

    it('hashes Map entries deterministically regardless of insertion order', () => {
        const mapA = new Map<string, number>([
            ['a', 1],
            ['b', 2],
        ]);
        const mapB = new Map<string, number>([
            ['b', 2],
            ['a', 1],
        ]);

        const [hashA, hashB] = [hashResourceKey(['/movements', mapA]), hashResourceKey(['/movements', mapB])];

        expect(hashA).toBe(hashB);
    });

    it('hashes Set entries deterministically regardless of insertion order', () => {
        const setA = new Set(['PEN', 'USD']);
        const setB = new Set(['USD', 'PEN']);

        const [hashA, hashB] = [hashResourceKey(['/movements', setA]), hashResourceKey(['/movements', setB])];

        expect(hashA).toBe(hashB);
    });

    it('hashes URLSearchParams deterministically regardless of distinct key order', () => {
        const paramsA = new URLSearchParams('type=DEBIT&page=1');
        const paramsB = new URLSearchParams('page=1&type=DEBIT');

        const [hashA, hashB] = [hashResourceKey(['/movements', paramsA]), hashResourceKey(['/movements', paramsB])];

        expect(hashA).toBe(hashB);
    });

    it('distinguishes URLSearchParams and bigint segments from plain objects, numbers, and strings', () => {
        const segments = [new URLSearchParams(), {}, 42n, '42', 42];

        const uniqueHashes = new Set(segments.map((segment) => hashResourceKey(['/movements', segment])));

        expect(uniqueHashes.size).toBe(5);
    });

    it('preserves relative order for repeated URLSearchParams keys while normalizing distinct key order', () => {
        const orderA = new URLSearchParams('tag=debit&tag=credit&page=1');
        const orderB = new URLSearchParams('page=1&tag=debit&tag=credit');
        const reversed = new URLSearchParams('page=1&tag=credit&tag=debit');

        const result = {
            distinctKeyOrderMatches:
                hashResourceKey(['/movements', orderA]) === hashResourceKey(['/movements', orderB]),
            repeatedKeyOrderDistinct:
                hashResourceKey(['/movements', orderA]) !== hashResourceKey(['/movements', reversed]),
        };

        expect(result).toEqual({
            distinctKeyOrderMatches: true,
            repeatedKeyOrderDistinct: true,
        });
    });

    it('allows shared non-cyclic object references inside the same tuple key', () => {
        const shared = { currency: 'PEN' };

        const [sharedHash, literalHash] = [
            hashResourceKey(['/movements', shared, shared]),
            hashResourceKey(['/movements', { currency: 'PEN' }, { currency: 'PEN' }]),
        ];

        expect(sharedHash).toBe(literalHash);
    });

    it('rejects circular references with a circular TypeError message', () => {
        const cyclic: Record<string, unknown> = { page: 1 };
        cyclic['self'] = cyclic;

        const act = () => hashResourceKey(['/movements', cyclic]);

        expect(act).toThrow('circular');
    });

    it.each([
        ['function', () => 'a'],
        ['symbol', Symbol('key')],
        ['symbol-keyed object', { [Symbol('tag')]: 'vip' }],
        [
            'custom class instance',
            new (class CustomFilter {
                readonly page = 1;
            })(),
        ],
        ['WeakMap', new WeakMap()],
    ])('rejects unsupported %s segment with TypeError', (_label, segment) => {
        const act = () => hashResourceKey(['/movements', segment]);

        expect(act).toThrow(TypeError);
    });

    it('distinguishes sparse arrays with holes from empty arrays and explicit undefined entries', () => {
        const sparseOne: unknown[] = [];
        sparseOne.length = 1;
        const sparseTwo: unknown[] = [];
        sparseTwo.length = 2;
        const variants = [[], sparseOne, sparseTwo, [undefined]];

        const uniqueHashes = new Set(variants.map((segment) => hashResourceKey(['/movements', segment])));

        expect(uniqueHashes.size).toBe(4);
    });

    it('distinguishes undefined tuple segments from null', () => {
        const [undefinedHash, nullHash] = [
            hashResourceKey(['/movements', undefined]),
            hashResourceKey(['/movements', null]),
        ];

        expect(undefinedHash).not.toBe(nullHash);
    });
});

describe('matchesResourcePrefix', () => {
    it('matches exact route keys', () => {
        const candidate = normalizeResourceKey('/movements');
        const prefix = normalizeResourceKey('/movements');

        const matches = matchesResourcePrefix(candidate, prefix);

        expect(matches).toBe(true);
    });

    it('matches nested REST subpaths under a route prefix', () => {
        const candidate = normalizeResourceKey('/movements/42');
        const prefix = normalizeResourceKey('/movements');

        const matches = matchesResourcePrefix(candidate, prefix);

        expect(matches).toBe(true);
    });

    it('does not falsely match sibling routes sharing only a string prefix', () => {
        const candidate = normalizeResourceKey('/movements-archive');
        const prefix = normalizeResourceKey('/movements');

        const matches = matchesResourcePrefix(candidate, prefix);

        expect(matches).toBe(false);
    });

    it('matches tuple keys sharing a leading route prefix', () => {
        const candidate = normalizeResourceKey(['/movements', { type: 'DEBIT' }]);
        const prefix = normalizeResourceKey('/movements');

        const matches = matchesResourcePrefix(candidate, prefix);

        expect(matches).toBe(true);
    });

    it('matches multi-segment tuple prefixes when every prefix segment equals candidate', () => {
        const candidate = normalizeResourceKey(['/movements', 'acc-1', { page: 1 }]);
        const matchingPrefix = normalizeResourceKey(['/movements', 'acc-1']);

        const matches = matchesResourcePrefix(candidate, matchingPrefix);

        expect(matches).toBe(true);
    });

    it('rejects multi-segment tuple prefixes when a segment diverges', () => {
        const candidate = normalizeResourceKey(['/movements', 'acc-1', { page: 1 }]);
        const nonMatchingPrefix = normalizeResourceKey(['/movements', 'acc-2']);

        const matches = matchesResourcePrefix(candidate, nonMatchingPrefix);

        expect(matches).toBe(false);
    });

    it.each([
        ['empty prefix', []],
        ['prefix longer than candidate', ['/movements', 'extra']],
    ])('returns false when given %s', (_label, prefix) => {
        const candidate = normalizeResourceKey('/movements');

        const matches = matchesResourcePrefix(candidate, prefix);

        expect(matches).toBe(false);
    });
});

describe('deriveResourceKeyFromUrl', () => {
    it.each(['/accounts', '/accounts?', '/accounts#summary'])(
        'normalizes plain path %s into string key /accounts',
        (url) => {
            const derived = deriveResourceKeyFromUrl(url);

            expect(derived).toBe('/accounts');
        },
    );

    it('separates URLs with distinct query values into different cache hashes', () => {
        const activeKey = deriveResourceKeyFromUrl('/accounts?status=active');
        const blockedKey = deriveResourceKeyFromUrl('/accounts?status=blocked');

        const [activeHash, blockedHash] = [hashResourceKey(activeKey), hashResourceKey(blockedKey)];

        expect(activeHash).not.toBe(blockedHash);
    });

    it('hashes URLs with equivalent reordered query parameters and hash fragments identically', () => {
        const reordered = deriveResourceKeyFromUrl('/accounts?page=1&status=active#top');
        const canonical = deriveResourceKeyFromUrl('/accounts?status=active&page=1');

        const [reorderedHash, canonicalHash] = [hashResourceKey(reordered), hashResourceKey(canonical)];

        expect(reorderedHash).toBe(canonicalHash);
    });

    it('separates absolute URLs from distinct origins while keeping path prefix matching', () => {
        const originA = deriveResourceKeyFromUrl('https://a.bank.local/accounts?status=active');
        const originB = deriveResourceKeyFromUrl('https://b.bank.local/accounts?status=active');

        const result = {
            distinctOrigins: hashResourceKey(originA) !== hashResourceKey(originB),
            matchesPrefix: matchesResourcePrefix(normalizeResourceKey(originA), normalizeResourceKey('/accounts')),
        };

        expect(result).toEqual({ distinctOrigins: true, matchesPrefix: true });
    });

    it('keeps the canonical path as segment 0 so prefix invalidation refreshes filtered URLs', () => {
        const derived = deriveResourceKeyFromUrl('/accounts?status=active');

        const matches = matchesResourcePrefix(normalizeResourceKey(derived), normalizeResourceKey('/accounts'));

        expect(matches).toBe(true);
    });
});

describe('isResourceRequest & deriveResourceKeyFromRequest', () => {
    it('returns true for ResourceRequest objects', () => {
        const request = { url: '/accounts' };

        const result = isResourceRequest(request);

        expect(result).toBe(true);
    });

    it.each<unknown>(['/accounts', ['/accounts', { page: 1 }], null])(
        'returns false for non-ResourceRequest value %j',
        (candidate) => {
            const result = isResourceRequest(candidate);

            expect(result).toBe(false);
        },
    );

    it('hashes equivalent URL query strings and ResourceRequest params identically with path prefix support', () => {
        const fromUrl = deriveResourceKeyFromUrl('/accounts?status=active&page=1');
        const fromRequest = deriveResourceKeyFromRequest({
            url: '/accounts',
            params: { page: 1, status: 'active', ignored: undefined },
        });

        const result = {
            sameHash: hashResourceKey(fromRequest) === hashResourceKey(fromUrl),
            matchesPrefix: matchesResourcePrefix(normalizeResourceKey(fromRequest), normalizeResourceKey('/accounts')),
        };

        expect(result).toEqual({ sameHash: true, matchesPrefix: true });
    });

    it('isolates distinct methods and bodies while normalizing header casing and preserving route prefix', () => {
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

        const result = {
            sameHeaderCaseMatches: hashResourceKey(postA) === hashResourceKey(postASameHeaderCase),
            uniqueVariantCount: new Set([hashResourceKey(getKey), hashResourceKey(postA), hashResourceKey(postB)]).size,
            matchesPrefix: matchesResourcePrefix(normalizeResourceKey(postA), normalizeResourceKey('/movements')),
        };

        expect(result).toEqual({
            sameHeaderCaseMatches: true,
            uniqueVariantCount: 3,
            matchesPrefix: true,
        });
    });
});

describe('isInactiveResourceInput & hashResourceInput', () => {
    it.each<unknown>([null, undefined, '', '   ', { url: '' }, { url: '   ' }])(
        'marks %j as inactive when no custom fetcher is provided',
        (candidate) => {
            const inactive = isInactiveResourceInput(candidate, false);

            expect(inactive).toBe(true);
        },
    );

    it('treats non-empty string keys and custom-fetcher tuple keys as active', () => {
        const result = {
            urlActive: !isInactiveResourceInput('/accounts', false),
            requestActive: !isInactiveResourceInput({ url: '/accounts' }, false),
            customEmptyStringActive: !isInactiveResourceInput('', true),
            customTupleActive: !isInactiveResourceInput(['/accounts'], true),
        };

        expect(result).toEqual({
            urlActive: true,
            requestActive: true,
            customEmptyStringActive: true,
            customTupleActive: true,
        });
    });

    it('produces identical canonical hashes for equivalent URLs and ResourceRequest objects', () => {
        const urlHash = hashResourceInput('/movements?type=DEBIT&page=1', false);
        const requestHash = hashResourceInput({ url: '/movements', params: { page: 1, type: 'DEBIT' } }, false);

        expect(urlHash).toBe(requestHash);
    });
});
