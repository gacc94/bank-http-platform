import { isValidHttpStatus } from '../status';
import type { HttpError, HttpErrorMapper } from './http-error';

const DEFAULT_REASON_FIELDS = ['code', 'errorCode'] as const;

// Restrict extracted `reason` values to compact symbolic identifiers so prose,
// HTML, stack traces, or PII never leak into `HttpError.reason` / `toJSON()`.
const SAFE_REASON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

export interface ProblemDetailsMapperOptions {
    /**
     * Ordered candidate property names checked on RFC 9457 Problem Details
     * payloads (`error.details`) for a machine-readable domain reason code.
     * Defaults to `['code', 'errorCode']`.
     */
    readonly reasonFields?: readonly string[];
    /**
     * When `true` (default), falls back to extracting the final slug from RFC 9457
     * `type` (ignoring `'about:blank'`, stripping query/fragment) when none of
     * `reasonFields` are present (e.g. `'https://api.bank.local/problems/insufficient-funds'`
     * -> `'insufficient-funds'`).
     */
    readonly extractFromType?: boolean;
    /**
     * Optional transformation applied to the extracted reason before validation
     * (e.g. `(raw) => raw.toUpperCase().replaceAll('-', '_')`).
     */
    readonly normalizeReason?: (rawReason: string) => string;
}

function sanitizeSymbolicReason(value: unknown, normalizeReason?: (raw: string) => string): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return undefined;
    }
    const candidate = normalizeReason ? normalizeReason(trimmed).trim() : trimmed;
    return SAFE_REASON_RE.test(candidate) ? candidate : undefined;
}

function extractReasonFromProblemType(typeValue: unknown): string | undefined {
    if (typeof typeValue !== 'string') {
        return undefined;
    }
    const trimmed = typeValue.trim();
    if (!trimmed || trimmed.toLowerCase() === 'about:blank') {
        return undefined;
    }

    if (/^https?:\/\//i.test(trimmed)) {
        try {
            const parsed = new URL(trimmed);
            const segments = parsed.pathname.split('/').filter(Boolean);
            return segments.at(-1);
        } catch {
            return undefined;
        }
    }

    const withoutQuery = (trimmed.split('#')[0] ?? '').split('?')[0] ?? '';
    const colonOrSlashParts = withoutQuery.split(/[/:]/).filter(Boolean);
    return colonOrSlashParts.at(-1);
}

/**
 * Creates an opt-in `HttpErrorMapper` for RFC 9457 (formerly RFC 7807) Problem
 * Details error responses (`{ type, title, status, detail, code }`), populating
 * `error.reason` with a validated symbolic domain code while preserving all
 * existing `HttpError` metadata and safety invariants.
 */
export function createProblemDetailsMapper(options: ProblemDetailsMapperOptions = {}): HttpErrorMapper {
    const reasonFields = options.reasonFields ?? DEFAULT_REASON_FIELDS;
    const extractFromType = options.extractFromType ?? true;
    const normalizeReason = options.normalizeReason;

    return (error: HttpError): HttpError => {
        if (error.reason !== undefined || error.status === undefined || !isValidHttpStatus(error.status)) {
            return error;
        }
        if (typeof error.details !== 'object' || error.details === null || Array.isArray(error.details)) {
            return error;
        }

        const payload = error.details as Record<string, unknown>;
        for (const field of reasonFields) {
            const reason = sanitizeSymbolicReason(payload[field], normalizeReason);
            if (reason) {
                return error.with({ reason });
            }
        }

        if (extractFromType) {
            const typeSlug = extractReasonFromProblemType(payload['type']);
            const reason = sanitizeSymbolicReason(typeSlug, normalizeReason);
            if (reason) {
                return error.with({ reason });
            }
        }

        return error;
    };
}

/**
 * Default RFC 9457 Problem Details mapper extracting `reason` from `code`,
 * `errorCode`, or the `type` URI slug (ignoring `'about:blank'`).
 */
export const problemDetailsMapper: HttpErrorMapper = createProblemDetailsMapper();
