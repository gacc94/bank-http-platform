import { describe, expect, it } from 'vitest';

import { buildRequestUrl, normalizeRoutePath } from '../../../src/index';

describe('normalizeRoutePath', () => {
    it.each([
        ['accounts', '/accounts'],
        ['/accounts/', '/accounts'],
        ['/', '/'],
    ])('normalizes relative path %s into canonical %s', (input, expected) => {
        const normalized = normalizeRoutePath(input);

        expect(normalized).toBe(expected);
    });

    it('strips query parameters when deriving a canonical route key', () => {
        const pathWithQuery = '/accounts/123?delay=200&fail=500';

        const normalized = normalizeRoutePath(pathWithQuery);

        expect(normalized).toBe('/accounts/123');
    });

    it('extracts normalized pathname from absolute HTTP URLs', () => {
        const absoluteUrl = 'https://api.bank.test/v1/accounts/';

        const normalized = normalizeRoutePath(absoluteUrl);

        expect(normalized).toBe('/v1/accounts');
    });
});

describe('buildRequestUrl', () => {
    it('joins baseUrl and relative path without duplicate slashes', () => {
        const baseUrl = 'http://localhost:3001/api/';

        const url = buildRequestUrl(baseUrl, '/accounts');

        expect(url).toBe('http://localhost:3001/api/accounts');
    });

    it('appends defined query parameters while omitting null and undefined values', () => {
        const params = {
            accountId: 'acc-1',
            limit: 10,
            includePending: true,
            omitted: undefined,
            alsoOmitted: null,
        };

        const url = buildRequestUrl('http://localhost:3001/api', '/movements', params);

        expect(url).toBe('http://localhost:3001/api/movements?accountId=acc-1&limit=10&includePending=true');
    });

    it('uses & separator when path already contains query parameters', () => {
        const pathWithQuery = '/accounts?active=1';

        const url = buildRequestUrl('http://localhost:3001/api', pathWithQuery, { page: 2 });

        expect(url).toBe('http://localhost:3001/api/accounts?active=1&page=2');
    });

    it('overrides duplicate query parameter keys already present in path', () => {
        const pathWithDuplicate = '/accounts?page=1&active=1';

        const url = buildRequestUrl('http://localhost:3001/api', pathWithDuplicate, { page: 3 });

        expect(url).toBe('http://localhost:3001/api/accounts?page=3&active=1');
    });

    it('preserves absolute path URLs without prepending baseUrl', () => {
        const externalUrl = 'https://other.test/health';

        const url = buildRequestUrl('http://localhost:3001/api', externalUrl);

        expect(url).toBe('https://other.test/health');
    });
});
