import { describe, expect, it } from 'vitest';

import { getHeaderCaseInsensitive, hasHeaderCaseInsensitive, mergeHeaders } from '../../../src/utils/headers';

describe('mergeHeaders', () => {
    it('overrides earlier headers case-insensitively without keeping duplicate keys', () => {
        const baseHeaders = { Accept: 'application/json', Authorization: 'Bearer old' };
        const overrides = { authorization: 'Bearer new', 'x-channel': 'mobile' };

        const merged = mergeHeaders(baseHeaders, overrides);

        expect(merged).toEqual({
            Accept: 'application/json',
            authorization: 'Bearer new',
            'x-channel': 'mobile',
        });
    });

    it('ignores undefined header maps safely', () => {
        const headers = { Accept: 'application/json' };

        const merged = mergeHeaders(undefined, headers, undefined);

        expect(merged).toEqual({ Accept: 'application/json' });
    });

    it('preserves special keys like __proto__ as own properties without prototype pollution', () => {
        const input = Object.create(null) as Record<string, string>;
        input['__proto__'] = 'custom-value';

        const merged = mergeHeaders(input);

        expect({
            hasOwnProto: Object.hasOwn(merged, '__proto__'),
            value: merged['__proto__'],
        }).toEqual({
            hasOwnProto: true,
            value: 'custom-value',
        });
    });

    it('removes previously set headers case-insensitively when overridden with undefined', () => {
        const base = { Accept: 'application/json', Authorization: 'Bearer secret' };
        const override: Record<string, string | undefined> = { authorization: undefined };

        const merged = mergeHeaders(base, override);

        expect(merged).toEqual({ Accept: 'application/json' });
    });
});

describe('hasHeaderCaseInsensitive', () => {
    it.each([
        [{ 'Content-Type': 'application/json' }, 'content-type'],
        [{ authorization: 'Bearer x' }, 'Authorization'],
    ])('matches header %o case-insensitively against %s', (headers, name) => {
        const found = hasHeaderCaseInsensitive(headers, name);

        expect(found).toBe(true);
    });

    it('returns false when the header is absent', () => {
        const headers = { Accept: 'application/json' };

        const found = hasHeaderCaseInsensitive(headers, 'Content-Type');

        expect(found).toBe(false);
    });
});

describe('getHeaderCaseInsensitive', () => {
    it('reads header values regardless of capitalization', () => {
        const headers = { 'X-Correlation-Id': 'corr-1' };

        const value = getHeaderCaseInsensitive(headers, 'x-correlation-id');

        expect(value).toBe('corr-1');
    });

    it('returns undefined when the requested header is absent', () => {
        const headers = { Accept: 'application/json' };

        const value = getHeaderCaseInsensitive(headers, 'x-correlation-id');

        expect(value).toBeUndefined();
    });
});
