export interface PatchProviderOptions {
    readonly baseUrl: string;
    readonly timeoutMs?: number;
    readonly withRetry: boolean;
}

export type PatchProviderResult =
    | { readonly status: 'updated'; readonly content: string }
    | { readonly status: 'already-configured' }
    | { readonly status: 'providers-not-found' };

const PACKAGE_NAME = '@bank-http/angular';
const ALREADY_CONFIGURED_RE = /\bprovideHttpPlatform\s*\(/;
const EXISTING_PACKAGE_IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*['"]@bank-http\/angular['"]\s*;?/;
const IMPORT_STATEMENT_RE = /^import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"][^'"]+['"]\s*;?/gm;

function escapeSingleQuotedString(value: string): string {
    return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\r', '\\r').replaceAll('\n', '\\n');
}

function detectIndentUnit(content: string): string {
    const match = /\n( +)\S/.exec(content);
    const spaces = match?.[1]?.length ?? 2;
    return spaces >= 4 ? '    ' : '  ';
}

function detectLineEnding(content: string): string {
    return content.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * Finds the start (`[`) and end (`]`) offsets of the `providers: [...]` array
 * while ignoring string literals, template literals, and comments.
 */
function findProvidersArrayBounds(
    content: string,
): { readonly openBracket: number; readonly closeBracket: number } | undefined {
    const providersMatch = /\bproviders\s*:\s*\[/.exec(content);
    if (!providersMatch) {
        return undefined;
    }

    const openBracket = providersMatch.index + providersMatch[0].length - 1;
    let depth = 0;
    let quote: "'" | '"' | '`' | undefined;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = openBracket; i < content.length; i += 1) {
        const ch = content[i];
        const next = content[i + 1];

        if (inLineComment) {
            if (ch === '\n') {
                inLineComment = false;
            }
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i += 1;
            }
            continue;
        }
        if (quote) {
            if (ch === '\\') {
                i += 1;
                continue;
            }
            if (ch === quote) {
                quote = undefined;
            }
            continue;
        }

        if (ch === '/' && next === '/') {
            inLineComment = true;
            i += 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i += 1;
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '[') {
            depth += 1;
        } else if (ch === ']') {
            depth -= 1;
            if (depth === 0) {
                return { openBracket, closeBracket: i };
            }
        }
    }

    return undefined;
}

function upsertLibraryImport(content: string, symbols: readonly string[], eol: string): string {
    const existing = EXISTING_PACKAGE_IMPORT_RE.exec(content);
    if (existing) {
        const currentSymbols = (existing[1] ?? '')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean);
        const merged = [...currentSymbols];
        for (const sym of symbols) {
            if (!merged.includes(sym)) {
                merged.push(sym);
            }
        }
        const replacement = `import { ${merged.join(', ')} } from '${PACKAGE_NAME}';`;
        return `${content.slice(0, existing.index)}${replacement}${content.slice(existing.index + existing[0].length)}`;
    }

    const importLine = `import { ${symbols.join(', ')} } from '${PACKAGE_NAME}';`;
    let lastImportEnd = -1;
    IMPORT_STATEMENT_RE.lastIndex = 0;
    for (let match = IMPORT_STATEMENT_RE.exec(content); match !== null; match = IMPORT_STATEMENT_RE.exec(content)) {
        lastImportEnd = match.index + match[0].length;
    }

    if (lastImportEnd === -1) {
        return `${importLine}${eol}${eol}${content}`;
    }

    return `${content.slice(0, lastImportEnd)}${eol}${importLine}${content.slice(lastImportEnd)}`;
}

function buildProviderExpression(options: PatchProviderOptions, baseIndent: string, unit: string, eol: string): string {
    const escapedBaseUrl = escapeSingleQuotedString(options.baseUrl);
    const hasCustomTimeout =
        typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0;

    if (options.withRetry) {
        const inner = `${baseIndent}${unit}`;
        const prop = `${baseIndent}${unit}${unit}`;
        const configLines = [`${prop}baseUrl: '${escapedBaseUrl}',`];
        if (hasCustomTimeout) {
            configLines.push(`${prop}timeoutMs: ${options.timeoutMs},`);
        }
        return [
            `${baseIndent}provideHttpPlatform(`,
            `${inner}{`,
            ...configLines,
            `${inner}},`,
            `${inner}withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),`,
            `${baseIndent}),`,
        ].join(eol);
    }

    const prop = `${baseIndent}${unit}`;
    const configLines = [`${prop}baseUrl: '${escapedBaseUrl}',`];
    if (hasCustomTimeout) {
        configLines.push(`${prop}timeoutMs: ${options.timeoutMs},`);
    }
    return [`${baseIndent}provideHttpPlatform({`, ...configLines, `${baseIndent}}),`].join(eol);
}

/**
 * Pure, idempotent source transformer that adds `provideHttpPlatform(...)` (and
 * optionally `withHttpRetry(...)`) to a standalone Angular `app.config.ts`.
 */
export function patchAppConfigProviders(source: string, options: PatchProviderOptions): PatchProviderResult {
    if (ALREADY_CONFIGURED_RE.test(source)) {
        return { status: 'already-configured' };
    }

    const bounds = findProvidersArrayBounds(source);
    if (!bounds) {
        return { status: 'providers-not-found' };
    }

    const eol = detectLineEnding(source);
    const unit = detectIndentUnit(source);
    const lineStart = source.lastIndexOf('\n', bounds.openBracket) + 1;
    const linePrefix = source.slice(lineStart, bounds.openBracket);
    const propertyIndent = /^(\s*)/.exec(linePrefix)?.[1] ?? unit;
    const itemIndent = `${propertyIndent}${unit}`;

    const inside = source.slice(bounds.openBracket + 1, bounds.closeBracket);
    const trimmedInside = inside.trim();
    const providerExpr = buildProviderExpression(options, itemIndent, unit, eol);

    let updatedArrayBody: string;
    if (trimmedInside.length === 0) {
        updatedArrayBody = `${eol}${providerExpr}${eol}${propertyIndent}`;
    } else if (!inside.includes('\n')) {
        const existingNormalized = trimmedInside.endsWith(',') ? trimmedInside : `${trimmedInside},`;
        updatedArrayBody = `${eol}${itemIndent}${existingNormalized}${eol}${providerExpr}${eol}${propertyIndent}`;
    } else {
        const trimmedRight = inside.trimEnd();
        const needsComma = !trimmedRight.endsWith(',');
        updatedArrayBody = `${trimmedRight}${needsComma ? ',' : ''}${eol}${providerExpr}${eol}${propertyIndent}`;
    }

    const withProvider = `${source.slice(0, bounds.openBracket + 1)}${updatedArrayBody}${source.slice(bounds.closeBracket)}`;
    const requiredSymbols = options.withRetry ? ['provideHttpPlatform', 'withHttpRetry'] : ['provideHttpPlatform'];
    const withImport = upsertLibraryImport(withProvider, requiredSymbols, eol);

    return { status: 'updated', content: withImport };
}
