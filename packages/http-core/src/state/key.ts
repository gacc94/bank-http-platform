import type { HttpMethod, RequestOptions } from '../http/types';
import { mergeHeaders } from '../utils/headers';
import { normalizeRoutePath } from '../utils/url';

/**
 * Declarative HTTP request descriptor accepted by `PlatformClient.resource()`
 * and `PlatformClient.mutation()`. Mirrors `RequestOptions` without exposing
 * `signal` (managed automatically) or `parse` (configured on resource/mutation options).
 */
export interface ResourceRequest<TBody = unknown> extends Omit<RequestOptions<TBody>, 'signal' | 'parse'> {
    readonly url: string;
    readonly method?: HttpMethod;
}

/**
 * Resource cache key contract:
 * - **String keys** identify canonical REST paths (e.g. `'/movements'`, `'/accounts/42'`).
 *   Query strings and origins are stripped during normalization so prefix invalidation
 *   stays predictable.
 * - **Tuple keys** must be used whenever a resource depends on query parameters or
 *   filter objects (e.g. `['/accounts', { type: 'savings' }]`).
 *
 * Supported tuple segment values: JSON primitives (`string`, `number`, `boolean`,
 * `null`, `undefined`), `bigint`, `Date`, `RegExp`, `URLSearchParams`, `Array`,
 * `Map`, `Set`, and plain objects (arrays and built-ins are hashed by their
 * canonical elements/value, ignoring extra expando properties). Functions,
 * symbols, circular references, and arbitrary class instances throw a
 * `TypeError` rather than colliding silently.
 */
export type ResourceKey = string | readonly unknown[];

export type NormalizedResourceKey = readonly unknown[];

export function normalizeResourceKey(key: ResourceKey): NormalizedResourceKey {
    if (typeof key === 'string') {
        return [normalizeRoutePath(key)];
    }

    const cloned = cloneKeyValue(key, new WeakSet()) as unknown[];
    if (cloned.length > 0 && typeof cloned[0] === 'string') {
        cloned[0] = normalizeRoutePath(cloned[0]);
    }
    return cloned;
}

/** Type guard distinguishing a declarative `ResourceRequest` object from tuple/string `ResourceKey`s. */
export function isResourceRequest(value: unknown): value is ResourceRequest {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        typeof (value as Record<string, unknown>)['url'] === 'string'
    );
}

/**
 * Determines whether a resource input (`ResourceKey`, URL string, or `ResourceRequest`)
 * represents an inactive/paused query that must remain idle without fetching.
 */
export function isInactiveResourceInput(input: unknown, hasCustomFetcher = false): boolean {
    return (
        input === null ||
        input === undefined ||
        (!hasCustomFetcher && typeof input === 'string' && input.trim().length === 0) ||
        (!hasCustomFetcher && isResourceRequest(input) && input.url.trim().length === 0)
    );
}

/**
 * Computes the canonical cache identity hash for any active resource input
 * (tuple/string `ResourceKey`, shorthand URL string, or `ResourceRequest`).
 */
export function hashResourceInput(input: ResourceKey | ResourceRequest, hasCustomFetcher = false): string {
    if (hasCustomFetcher) {
        return hashResourceKey(input as ResourceKey);
    }
    if (isResourceRequest(input)) {
        return hashResourceKey(deriveResourceKeyFromRequest(input));
    }
    return hashResourceKey(deriveResourceKeyFromUrl(input as string));
}

/**
 * Derives a collision-free `ResourceKey` from a full or relative URL string.
 * Preserves query parameters via `URLSearchParams` (and origin for absolute URLs)
 * while keeping the canonical pathname as segment `0` so prefix invalidation
 * (e.g. `invalidate('/accounts')`) still refreshes `/accounts?status=active`.
 */
export function deriveResourceKeyFromUrl(url: string): ResourceKey {
    const parsed = parseUrlParts(url);
    if (!parsed.origin && parsed.searchParams.size === 0) {
        return parsed.pathPart;
    }

    const segments: unknown[] = [parsed.pathPart];
    if (parsed.origin) {
        segments.push(parsed.origin);
    }
    if (parsed.searchParams.size > 0) {
        segments.push(parsed.searchParams);
    }
    return segments;
}

/**
 * Derives a collision-free `ResourceKey` from a declarative `ResourceRequest`.
 * Merges `request.params` into any URL query parameters so `{ url: '/accounts',
 * params: { status: 'active' } }` resolves to the exact same cache entry as
 * `'/accounts?status=active'`, while isolating distinct methods, bodies, or
 * headers and keeping the canonical pathname as segment `0` for prefix invalidation.
 */
export function deriveResourceKeyFromRequest(request: ResourceRequest): ResourceKey {
    const parsed = parseUrlParts(request.url);
    if (request.params) {
        for (const [key, value] of Object.entries(request.params)) {
            if (value !== undefined && value !== null) {
                parsed.searchParams.set(key, String(value));
            }
        }
    }

    const method = request.method ?? 'GET';
    const normalizedHeaders = normalizeRequestHeadersForKey(request.headers);
    const hasMeta = method !== 'GET' || request.body !== undefined || normalizedHeaders !== undefined;

    if (!parsed.origin && parsed.searchParams.size === 0 && !hasMeta) {
        return parsed.pathPart;
    }

    const segments: unknown[] = [parsed.pathPart];
    if (parsed.origin) {
        segments.push(parsed.origin);
    }
    if (parsed.searchParams.size > 0) {
        segments.push(parsed.searchParams);
    }
    if (hasMeta) {
        const meta: Record<string, unknown> = {};
        if (method !== 'GET') {
            meta['method'] = method;
        }
        if (request.body !== undefined) {
            meta['body'] = request.body;
        }
        if (normalizedHeaders !== undefined) {
            meta['headers'] = normalizedHeaders;
        }
        segments.push(meta);
    }

    return segments;
}

function parseUrlParts(url: string): { pathPart: string; origin?: string; searchParams: URLSearchParams } {
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) {
        try {
            const parsed = new URL(trimmed);
            return {
                pathPart: parsed.pathname,
                origin: parsed.origin,
                searchParams: new URLSearchParams(parsed.searchParams),
            };
        } catch {
            return { pathPart: trimmed, searchParams: new URLSearchParams() };
        }
    }

    const hashIndex = trimmed.indexOf('#');
    const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
    const queryIndex = withoutHash.indexOf('?');
    if (queryIndex >= 0) {
        const pathPart = withoutHash.slice(0, queryIndex);
        const queryPart = withoutHash.slice(queryIndex + 1);
        return {
            pathPart,
            searchParams: queryPart.length > 0 ? new URLSearchParams(queryPart) : new URLSearchParams(),
        };
    }

    return { pathPart: withoutHash, searchParams: new URLSearchParams() };
}

function normalizeRequestHeadersForKey(headers?: Record<string, string>): Record<string, string> | undefined {
    if (!headers) {
        return undefined;
    }
    const merged = mergeHeaders(headers);
    const entries = Object.entries(merged);
    if (entries.length === 0) {
        return undefined;
    }
    const normalized = Object.create(null) as Record<string, string>;
    for (const [key, value] of entries) {
        normalized[key.toLowerCase()] = value;
    }
    return normalized;
}

/**
 * Deterministic key serializer that recursively sorts plain object keys.
 * Ensures `['/movements', { a: 1, b: 2 }]` and `['/movements', { b: 2, a: 1 }]`
 * resolve to the exact same cache entry instead of missing on key order.
 */
export function hashResourceKey(key: ResourceKey): string {
    return stableStringify(normalizeResourceKey(key), new WeakSet());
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

        if (stableStringify(candidateSegment, new WeakSet()) !== stableStringify(prefixSegment, new WeakSet())) {
            return false;
        }
    }

    return true;
}

function isPlainObject(value: object): value is Record<string, unknown> {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === null || prototype === Object.prototype;
}

function assertSupportedScalar(value: unknown): void {
    if (typeof value === 'function' || typeof value === 'symbol') {
        throw new TypeError(`Unsupported ${typeof value} value in resource key`);
    }
}

function assertUnsupportedObject(value: object): never {
    const constructorName = (value as { constructor?: { name?: string } }).constructor?.name ?? 'Object';
    throw new TypeError(`Unsupported non-plain object in resource key: ${constructorName}`);
}

function assertNoSymbolKeys(value: Record<string, unknown>): void {
    if (Object.getOwnPropertySymbols(value).length > 0) {
        throw new TypeError('Resource key objects cannot contain symbol properties');
    }
}

function stableStringify(value: unknown, seen: WeakSet<object>): string {
    assertSupportedScalar(value);

    if (value === undefined) {
        return '__undefined__';
    }

    if (typeof value === 'bigint') {
        return `__bigint__:${value.toString()}`;
    }

    if (typeof value === 'number' && !Number.isFinite(value)) {
        return `__nonfinite__:${String(value)}`;
    }

    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }

    if (seen.has(value)) {
        throw new TypeError('Resource key cannot contain circular references');
    }

    seen.add(value);
    try {
        if (Array.isArray(value)) {
            const parts: string[] = [];
            for (let index = 0; index < value.length; index += 1) {
                parts.push(index in value ? stableStringify(value[index], seen) : '__hole__');
            }
            return `[${parts.join(',')}]`;
        }

        if (value instanceof Date) {
            return `__date__:${Number.isNaN(value.getTime()) ? 'Invalid' : value.toISOString()}`;
        }

        if (value instanceof RegExp) {
            return `__regexp__:${value.toString()}`;
        }

        if (value instanceof URLSearchParams) {
            // Sort stably by parameter name (matching standard `URLSearchParams.prototype.sort()`)
            // so key order is normalized while preserving relative order for repeated keys.
            const entries = Array.from(value.entries())
                .toSorted(([keyA], [keyB]) => (keyA < keyB ? -1 : keyA > keyB ? 1 : 0))
                .map(([k, v]) => `[${JSON.stringify(k)},${JSON.stringify(v)}]`);
            return `__searchparams__:[${entries.join(',')}]`;
        }

        if (value instanceof Map) {
            const entries = Array.from(value.entries())
                .map(([k, v]) => `[${stableStringify(k, seen)},${stableStringify(v, seen)}]`)
                .toSorted();
            return `__map__:[${entries.join(',')}]`;
        }

        if (value instanceof Set) {
            const items = Array.from(value.values())
                .map((item) => stableStringify(item, seen))
                .toSorted();
            return `__set__:[${items.join(',')}]`;
        }

        if (!isPlainObject(value)) {
            assertUnsupportedObject(value);
        }

        assertNoSymbolKeys(value);

        const sortedKeys = Object.keys(value).toSorted();
        const entries = sortedKeys
            .filter((key) => value[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key], seen)}`);

        return `{${entries.join(',')}}`;
    } finally {
        seen.delete(value);
    }
}

/**
 * Produces an isolated structural snapshot of key segments so mutating a
 * caller-owned filter object after creating a resource can never desync cache
 * lookups or subsequent prefix invalidations.
 */
function cloneKeyValue(value: unknown, seen: WeakSet<object>): unknown {
    assertSupportedScalar(value);

    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (seen.has(value)) {
        throw new TypeError('Resource key cannot contain circular references');
    }

    seen.add(value);
    try {
        if (value instanceof Date) {
            return new Date(value.getTime());
        }

        if (value instanceof RegExp) {
            return new RegExp(value.source, value.flags);
        }

        if (value instanceof URLSearchParams) {
            return new URLSearchParams(value);
        }

        if (value instanceof Map) {
            const cloned = new Map<unknown, unknown>();
            for (const [k, v] of value.entries()) {
                cloned.set(cloneKeyValue(k, seen), cloneKeyValue(v, seen));
            }
            return cloned;
        }

        if (value instanceof Set) {
            const cloned = new Set<unknown>();
            for (const item of value.values()) {
                cloned.add(cloneKeyValue(item, seen));
            }
            return cloned;
        }

        if (Array.isArray(value)) {
            const cloned: unknown[] = [];
            cloned.length = value.length;
            for (let index = 0; index < value.length; index += 1) {
                if (index in value) {
                    cloned[index] = cloneKeyValue(value[index], seen);
                }
            }
            return cloned;
        }

        if (!isPlainObject(value)) {
            assertUnsupportedObject(value);
        }

        assertNoSymbolKeys(value);

        const copy = Object.create(null) as Record<string, unknown>;
        for (const [key, entryValue] of Object.entries(value)) {
            copy[key] = cloneKeyValue(entryValue, seen);
        }
        return copy;
    } finally {
        seen.delete(value);
    }
}
