export type QueryParamValue = string | number | boolean | null | undefined;

export type QueryParams = Record<string, QueryParamValue>;

export interface BuildRequestUrlOptions {
    /**
     * Explicit allowlist of origins (e.g. `['https://auth.bank.internal']`)
     * permitted when a request passes an absolute URL whose origin differs from
     * `baseUrl`.
     */
    readonly allowedOrigins?: readonly string[];
}

const HTTP_SCHEME_RE = /^https?:\/\//i;
const ANY_SCHEME_RE = /^[a-z][a-z\d+\-.]*:/i;
const DOT_TRAVERSAL_RE = /(^|\/)\.\.(\/|$)/;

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
        result += encodeURIComponent(String(values[i])) + (strings[i + 1] ?? '');
    }
    return result;
}

/**
 * Normalizes a request path into a canonical leading-slash route key
 * (e.g. `accounts/` -> `/accounts`), used as the default loading and cache
 * identity so consumers do not need to repeat manual keys.
 */
export function normalizeRoutePath(path: string): string {
    if (HTTP_SCHEME_RE.test(path)) {
        try {
            return new URL(path).pathname.replace(/\/+$/, '') || '/';
        } catch {
            return path;
        }
    }

    const [withoutQuery = ''] = path.split('?');
    const trimmed = withoutQuery.replace(/^\/+|\/+$/g, '');
    return trimmed ? `/${trimmed}` : '/';
}

/**
 * Joins `baseUrl` with `path` without duplicate slashes, enforces origin and
 * traversal safety, and merges `params` cleanly into any existing query string
 * (replacing duplicate keys via `URLSearchParams.set()`).
 *
 * Security invariants:
 * - Rejects protocol-relative URLs (`//evil.com/...`) and non-HTTP(S) schemes.
 * - Rejects unencoded `..` dot-segment path traversal in request paths.
 * - When `baseUrl` or `options.allowedOrigins` is configured, rejects absolute
 *   URLs targeting origins outside `baseUrl`'s origin and `allowedOrigins` so
 *   auth headers/cookies can never leak to untrusted hosts.
 */
export function buildRequestUrl(
    baseUrl: string | undefined,
    path: string,
    params?: QueryParams,
    options?: BuildRequestUrlOptions,
): string {
    if (path.startsWith('//')) {
        throw new TypeError('Protocol-relative request URLs (e.g. "//host/path") are not allowed.');
    }

    const isAbsolute = HTTP_SCHEME_RE.test(path);
    if (!isAbsolute && ANY_SCHEME_RE.test(path)) {
        throw new TypeError(
            `Unsupported request URL scheme in "${path}". Only http(s) and relative paths are allowed.`,
        );
    }

    const pathnamePart = extractPathnameForTraversalCheck(path, isAbsolute);
    if (DOT_TRAVERSAL_RE.test(pathnamePart)) {
        throw new TypeError(`Path traversal segment ("..") is not allowed in request path "${path}".`);
    }

    if (isAbsolute) {
        validateAbsoluteOrigin(path, baseUrl, options?.allowedOrigins);
    }

    let url: string;
    if (isAbsolute || !baseUrl) {
        url = path;
    } else {
        const cleanBase = baseUrl.replace(/\/+$/, '');
        const cleanPath = path.replace(/^\/+/, '');
        url = cleanPath ? `${cleanBase}/${cleanPath}` : cleanBase;
    }

    if (!params) {
        return url;
    }

    const queryIndex = url.indexOf('?');
    const basePart = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
    const existingQuery = queryIndex >= 0 ? url.slice(queryIndex + 1) : '';
    const searchParams = new URLSearchParams(existingQuery);

    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
            searchParams.set(key, String(value));
        }
    }

    const queryString = searchParams.toString();
    return queryString ? `${basePart}?${queryString}` : basePart;
}

function extractPathnameForTraversalCheck(path: string, isAbsolute: boolean): string {
    const withoutFragment = path.split('#')[0] ?? '';
    const withoutQuery = withoutFragment.split('?')[0] ?? '';
    if (!isAbsolute) {
        return withoutQuery;
    }
    const schemeEnd = withoutQuery.indexOf('://');
    const firstSlashAfterHost = withoutQuery.indexOf('/', schemeEnd + 3);
    return firstSlashAfterHost >= 0 ? withoutQuery.slice(firstSlashAfterHost) : '/';
}

function validateAbsoluteOrigin(
    absolutePath: string,
    baseUrl: string | undefined,
    allowedOrigins: readonly string[] | undefined,
): void {
    let targetOrigin: string;
    try {
        targetOrigin = new URL(absolutePath).origin;
    } catch {
        throw new TypeError(`Invalid absolute request URL "${absolutePath}".`);
    }

    if (baseUrl === undefined && allowedOrigins === undefined) {
        return;
    }

    const permitted = new Set<string>();
    if (baseUrl && HTTP_SCHEME_RE.test(baseUrl)) {
        try {
            permitted.add(new URL(baseUrl).origin);
        } catch {
            // Invalid baseUrl cannot authorize any foreign origin.
        }
    }
    if (allowedOrigins) {
        for (const entry of allowedOrigins) {
            try {
                permitted.add(new URL(entry).origin);
            } catch {
                // Ignore malformed origin entries in allowlist.
            }
        }
    }

    if (!permitted.has(targetOrigin)) {
        throw new TypeError(
            `Absolute URL origin "${targetOrigin}" is not allowed. Add it to config.allowedOrigins if intentional.`,
        );
    }
}
