import { normalizeRoutePath } from '../utils/url';

/**
 * Resource cache key contract:
 * - **String keys** identify canonical REST paths (e.g. `'/movements'`, `'/accounts/42'`).
 *   Query strings and origins are stripped during normalization so prefix invalidation
 *   stays predictable.
 * - **Tuple keys** must be used whenever a resource depends on query parameters or
 *   filter objects (e.g. `['/accounts', { type: 'savings' }]`).
 */
export type ResourceKey = string | readonly unknown[];

export type NormalizedResourceKey = readonly unknown[];

export function normalizeResourceKey(key: ResourceKey): NormalizedResourceKey {
    if (typeof key === 'string') {
        return [normalizeRoutePath(key)];
    }

    if (key.length > 0 && typeof key[0] === 'string') {
        return [normalizeRoutePath(key[0]), ...key.slice(1).map((segment) => cloneKeyValue(segment))];
    }

    return key.map((segment) => cloneKeyValue(segment));
}

/**
 * Deterministic key serializer that recursively sorts plain object keys.
 * Ensures `['/movements', { a: 1, b: 2 }]` and `['/movements', { b: 2, a: 1 }]`
 * resolve to the exact same cache entry instead of missing on key order.
 */
export function hashResourceKey(key: ResourceKey): string {
    return stableStringify(normalizeResourceKey(key));
}

/**
 * Matches a cached resource key against an invalidation prefix.
 * Supports both tuple prefixes (`['/movements']` matches `['/movements', { page: 1 }]`)
 * and REST path hierarchy prefixes (`'/movements'` matches `'/movements/42'`).
 */
export function matchesResourcePrefix(candidate: NormalizedResourceKey, prefix: NormalizedResourceKey): boolean {
    if (prefix.length === 0 || candidate.length < prefix.length) {
        return false;
    }

    for (let index = 0; index < prefix.length; index += 1) {
        const prefixSegment = prefix[index];
        const candidateSegment = candidate[index];

        if (
            index === 0 &&
            prefix.length === 1 &&
            typeof prefixSegment === 'string' &&
            typeof candidateSegment === 'string'
        ) {
            if (candidateSegment === prefixSegment || candidateSegment.startsWith(`${prefixSegment}/`)) {
                return true;
            }
            return false;
        }

        if (stableStringify(candidateSegment) !== stableStringify(prefixSegment)) {
            return false;
        }
    }

    return true;
}

function stableStringify(value: unknown): string {
    if (value === undefined) {
        return '__undefined__';
    }

    if (typeof value === 'number' && !Number.isFinite(value)) {
        return `__nonfinite__:${String(value)}`;
    }

    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }

    if (Array.isArray(value)) {
        return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    }

    if (value instanceof Date) {
        return `__date__:${Number.isNaN(value.getTime()) ? 'Invalid' : value.toISOString()}`;
    }

    if (value instanceof RegExp) {
        return `__regexp__:${value.toString()}`;
    }

    if (value instanceof Map) {
        const entries = Array.from(value.entries())
            .map(([k, v]) => `[${stableStringify(k)},${stableStringify(v)}]`)
            .toSorted();
        return `__map__:[${entries.join(',')}]`;
    }

    if (value instanceof Set) {
        const items = Array.from(value.values())
            .map((item) => stableStringify(item))
            .toSorted();
        return `__set__:[${items.join(',')}]`;
    }

    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).toSorted();
    const entries = sortedKeys
        .filter((key) => record[key] !== undefined)
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);

    return `{${entries.join(',')}}`;
}

/**
 * Produces an isolated structural snapshot of key segments so mutating a
 * caller-owned filter object after creating a resource can never desync cache
 * lookups or subsequent prefix invalidations.
 */
function cloneKeyValue(value: unknown): unknown {
    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (value instanceof Date) {
        return new Date(value.getTime());
    }

    if (value instanceof RegExp) {
        return new RegExp(value.source, value.flags);
    }

    if (value instanceof Map) {
        const cloned = new Map<unknown, unknown>();
        for (const [k, v] of value.entries()) {
            cloned.set(cloneKeyValue(k), cloneKeyValue(v));
        }
        return cloned;
    }

    if (value instanceof Set) {
        const cloned = new Set<unknown>();
        for (const item of value.values()) {
            cloned.add(cloneKeyValue(item));
        }
        return cloned;
    }

    if (Array.isArray(value)) {
        return value.map((item) => cloneKeyValue(item));
    }

    const copy = Object.create(null) as Record<string, unknown>;
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
        copy[key] = cloneKeyValue(entryValue);
    }
    return copy;
}
