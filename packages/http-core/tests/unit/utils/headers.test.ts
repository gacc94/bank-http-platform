import { describe, expect, it } from 'vitest';

import { getHeaderCaseInsensitive, hasHeaderCaseInsensitive, mergeHeaders } from '../../../src/utils/headers';

describe('mergeHeaders', () => {
    it('overrides earlier headers case-insensitively without keeping duplicate keys', () => {
        const merged = mergeHeaders(
            { Accept: 'application/json', Authorization: 'Bearer old' },
            { authorization: 'Bearer new', 'x-channel': 'mobile' },
        );

        expect(merged).toEqual({
            Accept: 'application/json',
            authorization: 'Bearer new',
            'x-channel': 'mobile',
        });
    });

    it('ignores undefined header maps safely', () => {
        const merged = mergeHeaders(undefined, { Accept: 'application/json' }, undefined);

        expect(merged).toEqual({ Accept: 'application/json' });
    });

    it('preserves special keys like __proto__ without prototype pollution', () => {
        const input = Object.create(null) as Record<string, string>;
        input['__proto__'] = 'custom-value';

        const merged = mergeHeaders(input);

        expect(Object.hasOwn(merged, '__proto__')).toBe(true);
        expect(merged['__proto__']).toBe('custom-value');
    });
});

describe('hasHeaderCaseInsensitive', () => {
    it('matches header names regardless of capitalization', () => {
        expect(hasHeaderCaseInsensitive({ 'Content-Type': 'application/json' }, 'content-type')).toBe(true);
        expect(hasHeaderCaseInsensitive({ authorization: 'Bearer x' }, 'Authorization')).toBe(true);
    });

    it('returns false when the header is absent', () => {
        expect(hasHeaderCaseInsensitive({ Accept: 'application/json' }, 'Content-Type')).toBe(false);
    });
});

describe('getHeaderCaseInsensitive', () => {
    it('reads header values regardless of capitalization and returns undefined when absent', () => {
        expect(getHeaderCaseInsensitive({ 'X-Correlation-Id': 'corr-1' }, 'x-correlation-id')).toBe('corr-1');
        expect(getHeaderCaseInsensitive({ Accept: 'application/json' }, 'x-correlation-id')).toBeUndefined();
    });
});
