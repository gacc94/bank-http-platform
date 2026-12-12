import { describe, expect, it } from 'vitest';

import { buildRequestUrl, encodePath, normalizeRoutePath, sanitizeUrlForTelemetry } from '../../../src/index';

describe('encodePath', () => {
    it('URI-encodes every interpolated segment to neutralize path traversal characters', () => {
        const maliciousId = '../admin?role=super';

        const safe = encodePath`/accounts/${maliciousId}/details`;

        expect(safe).toBe('/accounts/..%2Fadmin%3Frole%3Dsuper/details');
    });

    it.each(['', '.', '..'])('throws TypeError for unsafe or empty segment %j', (invalidSegment) => {
        const act = () => encodePath`/movements/${invalidSegment}`;

        expect(act).toThrow(TypeError);
    });
});

describe('normalizeRoutePath', () => {
    it.each([
        ['accounts', '/accounts'],
        ['/accounts/', '/accounts'],
        ['/', '/'],
    ])('normalizes relative path %s into canonical %s', (input, expected) => {
        const normalized = normalizeRoutePath(input);

        expect(normalized).toBe(expected);
    });

    it('strips query parameters and fragments when deriving a canonical route key', () => {
        const pathWithQueryAndFragment = '/accounts/123?delay=200&fail=500#details';

        const normalized = normalizeRoutePath(pathWithQueryAndFragment);

        expect(normalized).toBe('/accounts/123');
    });

    it('strips fragments from relative paths without query strings', () => {
        const pathWithFragment = '/clients#profile';

        const normalized = normalizeRoutePath(pathWithFragment);

        expect(normalized).toBe('/clients');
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

    it('allows same-origin absolute URLs matching baseUrl origin', () => {
        const sameOriginUrl = 'http://localhost:3001/v2/health';

        const url = buildRequestUrl('http://localhost:3001/api', sameOriginUrl);

        expect(url).toBe('http://localhost:3001/v2/health');
    });

    it('allows foreign absolute URLs when explicitly permitted via allowedOrigins', () => {
        const externalUrl = 'https://other.test/health';

        const url = buildRequestUrl('http://localhost:3001/api', externalUrl, undefined, {
            allowedOrigins: ['https://other.test'],
        });

        expect(url).toBe('https://other.test/health');
    });

    it('rejects foreign absolute URLs whose origin is not in baseUrl or allowedOrigins', () => {
        const untrustedUrl = 'https://evil.example/steal';

        const act = () => buildRequestUrl('http://localhost:3001/api', untrustedUrl);

        expect(act).toThrow('is not allowed');
    });

    it('rejects protocol-relative URLs even when baseUrl is omitted', () => {
        const protocolRelative = '//evil.example/steal';

        const act = () => buildRequestUrl(undefined, protocolRelative);

        expect(act).toThrow('not allowed');
    });

    it.each(['/\\evil.example/steal', '\\\\evil.example/steal', '/accounts\\..\\admin'])(
        'rejects backslash URL bypass %s even when baseUrl is omitted',
        (maliciousPath) => {
            const act = () => buildRequestUrl(undefined, maliciousPath);

            expect(act).toThrow('not allowed');
        },
    );

    it.each(['/accounts/../admin', '/accounts/%2e%2e/admin', '/accounts/.%2e/admin', '/accounts/%2e./admin'])(
        'rejects raw and percent-encoded dot-segment traversal in %s',
        (traversalPath) => {
            const act = () => buildRequestUrl('http://localhost:3001/api', traversalPath);

            expect(act).toThrow('Path traversal');
        },
    );

    it('rejects absolute URLs by default when neither baseUrl nor allowedOrigins is configured', () => {
        const externalUrl = 'https://evil.example/steal';

        const act = () => buildRequestUrl(undefined, externalUrl);

        expect(act).toThrow('is not allowed');
    });

    it('rejects non-HTTP(S) URL schemes such as javascript:', () => {
        const unsafeScheme = 'javascript:alert(1)';

        const act = () => buildRequestUrl('http://localhost:3001/api', unsafeScheme);

        expect(act).toThrow('Unsupported request URL scheme');
    });

    it('validates pre-resolved relative URLs without duplicating baseUrl prefix while still blocking escapes', () => {
        const baseUrl = '/api';

        const valid = buildRequestUrl(baseUrl, '/api/accounts?v=2', undefined, { preResolved: true });
        let threwOnEscape = false;
        try {
            buildRequestUrl(baseUrl, '/admin', undefined, { preResolved: true });
        } catch {
            threwOnEscape = true;
        }

        expect({ valid, threwOnEscape }).toEqual({
            valid: '/api/accounts?v=2',
            threwOnEscape: true,
        });
    });

    it('rejects absolute URLs containing embedded credentials even on an allowed origin', () => {
        const credentialedUrl = 'http://user:pass@localhost:3001/api/accounts';

        const act = () => buildRequestUrl('http://localhost:3001/api', credentialedUrl);

        expect(act).toThrow('embedded credentials');
    });

    it('omits raw query parameters and PII from validation error messages', () => {
        let message = '';
        try {
            buildRequestUrl('http://localhost:3001/api', '/clients/../admin?dni=12345678');
        } catch (error) {
            message = error instanceof Error ? error.message : '';
        }

        expect(message.includes('12345678')).toBe(false);
    });

    it('throws TypeError when allowedOrigins contains a malformed entry without scheme', () => {
        const malformedOrigins = ['bank.internal'];

        const act = () =>
            buildRequestUrl('http://localhost:3001/api', '/accounts', undefined, {
                allowedOrigins: malformedOrigins,
            });

        expect(act).toThrow('Invalid allowedOrigins entry');
    });
});

describe('sanitizeUrlForTelemetry', () => {
    it('strips embedded credentials, query strings, and fragments from absolute URLs', () => {
        const rawUrl = 'https://alice:secret@bff.bank.local/api/clients?dni=12345678#details';

        const sanitized = sanitizeUrlForTelemetry(rawUrl);

        expect(sanitized).toBe('https://bff.bank.local/api/clients');
    });

    it('strips query strings and fragments from relative paths', () => {
        const rawUrl = '/api/clients?dni=12345678#profile';

        const sanitized = sanitizeUrlForTelemetry(rawUrl);

        expect(sanitized).toBe('/api/clients');
    });
});
