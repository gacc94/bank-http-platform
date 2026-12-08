/**
 * Merges HTTP header maps case-insensitively (per RFC 9110): later maps replace
 * earlier entries regardless of casing (e.g. `authorization` overrides `Authorization`)
 * instead of sending duplicate headers with different capitalization.
 */
export function mergeHeaders(...sources: ReadonlyArray<Record<string, string> | undefined>): Record<string, string> {
    const entries = new Map<string, readonly [string, string]>();

    for (const source of sources) {
        if (!source) {
            continue;
        }
        for (const [name, value] of Object.entries(source)) {
            entries.set(name.toLowerCase(), [name, value]);
        }
    }

    const result: Record<string, string> = {};
    for (const [originalName, value] of entries.values()) {
        result[originalName] = value;
    }
    return result;
}

/**
 * Checks whether a header map already contains a header name regardless of casing.
 */
export function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
    const target = name.toLowerCase();
    return Object.keys(headers).some((key) => key.toLowerCase() === target);
}
