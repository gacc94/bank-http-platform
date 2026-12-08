export type QueryParamValue = string | number | boolean | null | undefined;

export type QueryParams = Record<string, QueryParamValue>;

/**
 * Normalizes a request path into a canonical leading-slash route key
 * (e.g. `accounts/` -> `/accounts`), used as the default loading and cache
 * identity so consumers do not need to repeat manual keys.
 */
export function normalizeRoutePath(path: string): string {
    if (/^https?:\/\//i.test(path)) {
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
 * Joins `baseUrl` with `path` without duplicate slashes and merges `params`
 * cleanly into any existing query string (replacing duplicate keys via
 * `URLSearchParams.set()`).
 */
export function buildRequestUrl(baseUrl: string | undefined, path: string, params?: QueryParams): string {
    const isAbsolute = /^https?:\/\//i.test(path);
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
