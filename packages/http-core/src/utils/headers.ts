/**
 * Merges HTTP header maps case-insensitively (per RFC 9110): later maps replace
 * earlier entries regardless of casing (e.g. `authorization` overrides `Authorization`)
 * instead of sending duplicate headers with different capitalization. Entries set to
 * `undefined` remove any previously registered header with the same name.
 */
export function mergeHeaders(
    ...sources: ReadonlyArray<Record<string, string | undefined> | undefined>
): Record<string, string> {
    const entries = new Map<string, readonly [string, string]>();

    for (const source of sources) {
        if (!source) {
            continue;
        }
        for (const [name, value] of Object.entries(source)) {
            const normalizedName = name.toLowerCase();
            if (value === undefined) {
                entries.delete(normalizedName);
            } else {
                entries.set(normalizedName, [name, value]);
            }
        }
    }

    const result = Object.create(null) as Record<string, string>;
    for (const [originalName, value] of entries.values()) {
        result[originalName] = value;
    }
    return result;
}

/**
 * Reads a header value regardless of capitalization, returning `undefined` when absent.
 */
export function getHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === target) {
            return value;
        }
    }
    return undefined;
}

/**
 * Checks whether a header map already contains a header name regardless of casing.
 */
export function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
    return getHeaderCaseInsensitive(headers, name) !== undefined;
}
