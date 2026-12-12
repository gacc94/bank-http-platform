export type QueryParamValue = string | number | boolean | null | undefined;

export type QueryParams = Record<string, QueryParamValue>;

export interface BuildRequestUrlOptions {
    /**
     * Explicit allowlist of origins (e.g. `['https://auth.bank.internal']`)
     * permitted when a request passes an absolute URL whose origin differs from
     * `baseUrl` (or `location.origin`). Every entry must be a valid `http(s)` URL.
     */
    readonly allowedOrigins?: readonly string[];
    /**
     * When `true`, treats `path` as already joined with `baseUrl` (e.g. when
     * re-validating a URL mutated by an interceptor) so relative `baseUrl`
     * prefixes are not duplicated while keeping every security check active.
     */
    readonly preResolved?: boolean;
}

const HTTP_SCHEME_RE = /^https?:\/\//i;
const ANY_SCHEME_RE = /^[a-z][a-z\d+\-.]*:/i;
const ENCODED_DOT_SEGMENT_RE = /^(?:\.|%2e){2}$/i;
const SYNTHETIC_RELATIVE_ORIGIN = 'http://relative.invalid';

/**
 * Tagged template helper that safely URI-encodes every interpolated path segment,
 * preventing path traversal (e.g. `id = '../admin'`) when building dynamic routes:
 *
 * ```ts
 * api.get(encodePath`/accounts/${accountId}`);
 * ```
 */
export function encodePath(strings: TemplateStringsArray, ...values: readonly (string | number | boolean)[]): string {
    let result = strings[0] ?? '';
    for (let i = 0; i < values.length; i += 1) {
        const segment = String(values[i]);
        if (segment.length === 0 || segment === '.' || segment === '..') {
            throw new TypeError(
                'Invalid path segment in encodePath: empty segments and dot-segments ("." / "..") are not allowed.',
            );
        }
        result += encodeURIComponent(segment) + (strings[i + 1] ?? '');
    }
    return result;
}

/**
 * Normalizes a request path into a canonical leading-slash route key
 * (e.g. `accounts/` -> `/accounts`), used as the default loading key and base
 * route prefix for cache invalidation.
 */
export function normalizeRoutePath(path: string): string {
    if (HTTP_SCHEME_RE.test(path)) {
        try {
            return new URL(path).pathname.replace(/\/+$/, '') || '/';
        } catch {
            return path;
        }
    }

    const withoutFragment = path.split('#')[0] ?? '';
    const [withoutQuery = ''] = withoutFragment.split('?');
    const trimmed = withoutQuery.replace(/^\/+|\/+$/g, '');
    return trimmed ? `/${trimmed}` : '/';
}

/**
 * Strips query strings, fragments, and embedded credentials from a request URL
 * before passing it to telemetry observers (`onError`) to prevent PII leakage.
 */
export function sanitizeUrlForTelemetry(rawUrl: string): string {
    try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname}`;
    } catch {
        const withoutFragment = rawUrl.split('#')[0] ?? rawUrl;
        return withoutFragment.split('?')[0] ?? withoutFragment;
    }
}

/**
 * Joins `baseUrl` with `path`, validates the **resolved WHATWG `URL`** against
 * origin and traversal invariants (deny-by-default), and merges `params` cleanly
 * into any existing query string (replacing duplicate keys via `URLSearchParams.set()`).
 *
 * Security invariants:
 * - Rejects backslashes (`/\evil.com`, `\\evil.com`), protocol-relative URLs
 *   (`//evil.com`), and non-HTTP(S) schemes (`javascript:`, `data:`, etc.).
 * - Rejects both raw (`..`) and percent-encoded (`%2e%2e`, `.%2e`, `%2e.`)
 *   dot-segment traversal, and verifies the resolved pathname never escapes `baseUrl`.
 * - Enforces a deny-by-default origin allowlist: absolute URLs are only permitted
 *   when their resolved origin matches `baseUrl`, the current page origin
 *   (`location.origin`), or an explicit entry in `options.allowedOrigins`.
 */
export function buildRequestUrl(
    baseUrl: string | undefined,
    path: string,
    params?: QueryParams,
    options?: BuildRequestUrlOptions,
): string {
    if (path.startsWith('//') || path.includes('\\')) {
        throw new TypeError('Unsafe request path: protocol-relative paths and backslashes are not allowed.');
    }

    const isAbsolute = HTTP_SCHEME_RE.test(path);
    if (!isAbsolute && ANY_SCHEME_RE.test(path)) {
        throw new TypeError('Unsupported request URL scheme. Only http(s) and relative paths are allowed.');
    }

    const rawPathname = extractRawPathname(path, isAbsolute);
    if (hasDotTraversalSegment(rawPathname)) {
        throw new TypeError('Path traversal segment ("..") is not allowed in request path.');
    }

    const hasAbsoluteBase = Boolean(baseUrl && HTTP_SCHEME_RE.test(baseUrl));
    const pageOrigin = getBrowserPageOrigin();
    const referenceOrigin = hasAbsoluteBase
        ? parseOriginOrThrow(baseUrl!, 'baseUrl')
        : (pageOrigin ?? SYNTHETIC_RELATIVE_ORIGIN);

    const permittedOrigins = buildPermittedOrigins(
        hasAbsoluteBase ? referenceOrigin : pageOrigin,
        options?.allowedOrigins,
    );

    const basePrefix = hasAbsoluteBase
        ? new URL(baseUrl!).pathname.replace(/\/+$/, '')
        : baseUrl
          ? `/${baseUrl.replace(/^\/+|\/+$/g, '')}`.replace(/^\/$/, '')
          : '';

    let resolved: URL;
    if (isAbsolute) {
        try {
            resolved = new URL(path);
        } catch {
            throw new TypeError('Invalid absolute request URL.');
        }
        if (resolved.username || resolved.password) {
            throw new TypeError('Absolute request URLs with embedded credentials are not allowed.');
        }
        if (!permittedOrigins.has(resolved.origin)) {
            throw new TypeError(
                `Absolute URL origin "${resolved.origin}" is not allowed. Add it to config.allowedOrigins if intentional.`,
            );
        }
    } else {
        const cleanPath = path.replace(/^\/+/, '');
        const joinedRelative = options?.preResolved
            ? path.startsWith('/')
                ? path
                : `/${path}`
            : basePrefix
              ? cleanPath
                  ? `${basePrefix}/${cleanPath}`
                  : basePrefix
              : path.startsWith('/')
                ? path
                : `/${path}`;

        try {
            resolved = new URL(joinedRelative, `${referenceOrigin}/`);
        } catch {
            throw new TypeError('Invalid request path.');
        }

        if (resolved.username || resolved.password) {
            throw new TypeError('Request URLs with embedded credentials are not allowed.');
        }

        if (resolved.origin !== referenceOrigin) {
            throw new TypeError('Resolved request origin escaped expected base origin.');
        }

        if (basePrefix && resolved.pathname !== basePrefix && !resolved.pathname.startsWith(`${basePrefix}/`)) {
            throw new TypeError(`Resolved request path escaped base path "${basePrefix}".`);
        }
    }

    if (params) {
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null) {
                resolved.searchParams.set(key, String(value));
            }
        }
    }

    if (isAbsolute || hasAbsoluteBase) {
        return resolved.toString();
    }

    const relativeResult = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    // Preserve caller's leading-slash style when neither `baseUrl` nor `path` had one.
    if (!basePrefix && !path.startsWith('/') && relativeResult.startsWith('/')) {
        return relativeResult.slice(1);
    }
    return relativeResult;
}

function extractRawPathname(path: string, isAbsolute: boolean): string {
    const withoutFragment = path.split('#')[0] ?? '';
    const withoutQuery = withoutFragment.split('?')[0] ?? '';
    if (!isAbsolute) {
        return withoutQuery;
    }
    const schemeEnd = withoutQuery.indexOf('://');
    const firstSlashAfterHost = withoutQuery.indexOf('/', schemeEnd + 3);
    return firstSlashAfterHost >= 0 ? withoutQuery.slice(firstSlashAfterHost) : '/';
}

function hasDotTraversalSegment(pathname: string): boolean {
    for (const segment of pathname.split('/')) {
        if (ENCODED_DOT_SEGMENT_RE.test(segment)) {
            return true;
        }
        try {
            if (decodeURIComponent(segment) === '..') {
                return true;
            }
        } catch {
            // Malformed percent-encoding stays safe unless it matches raw dot traversal above.
        }
    }
    return false;
}

function getBrowserPageOrigin(): string | undefined {
    const location = (globalThis as { location?: { origin?: unknown } }).location;
    if (typeof location?.origin === 'string' && HTTP_SCHEME_RE.test(location.origin)) {
        return location.origin;
    }
    return undefined;
}

/**
 * Validates that every configured `allowedOrigins` entry is a well-formed
 * `http(s)` origin URL, failing fast on configuration typos.
 */
export function assertValidAllowedOrigins(allowedOrigins: readonly string[] | undefined): void {
    if (!allowedOrigins) {
        return;
    }
    for (const entry of allowedOrigins) {
        parseOriginOrThrow(entry, 'allowedOrigins entry');
    }
}

function parseOriginOrThrow(value: string, label: string): string {
    if (!HTTP_SCHEME_RE.test(value)) {
        throw new TypeError(`Invalid ${label}: expected an absolute http(s) URL.`);
    }
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        throw new TypeError(`Invalid ${label}: expected an absolute http(s) URL.`);
    }
    if (parsed.username || parsed.password) {
        throw new TypeError(`Invalid ${label}: embedded credentials are not allowed.`);
    }
    return parsed.origin;
}

function buildPermittedOrigins(
    defaultOrigin: string | undefined,
    allowedOrigins: readonly string[] | undefined,
): Set<string> {
    const permitted = new Set<string>();
    if (defaultOrigin) {
        permitted.add(defaultOrigin);
    }
    if (allowedOrigins) {
        for (const entry of allowedOrigins) {
            permitted.add(parseOriginOrThrow(entry, 'allowedOrigins entry'));
        }
    }
    return permitted;
}
