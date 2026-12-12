import type { HttpMethod, RawResponse } from './types';

/**
 * Uniform error taxonomy exposed to every consumer regardless of framework or
 * backend failure mode. Consumers never have to inspect raw `TypeError`,
 * `DOMException`, or malformed JSON errors from `fetch`.
 */
export type HttpErrorCode =
    | 'NETWORK_ERROR'
    | 'TIMEOUT_ERROR'
    | 'ABORTED_ERROR'
    | 'HTTP_CLIENT_ERROR'
    | 'HTTP_SERVER_ERROR'
    | 'PARSE_ERROR'
    | 'UNKNOWN_ERROR';

export interface HttpErrorOptions {
    code: HttpErrorCode;
    message: string;
    status?: number;
    details?: unknown;
    correlationId?: string;
    retryable?: boolean;
    /** Parsed delay in milliseconds derived from an HTTP `Retry-After` response header, if present. */
    retryAfterMs?: number;
    cause?: unknown;
}

// Branded with `Symbol.for` so `isHttpError()` stays reliable across ESM/CJS
// boundaries or multiple module evaluations where `instanceof` alone can fail.
const HTTP_ERROR_SYMBOL = Symbol.for('@bank-http/core.http-error');
const MAX_PLAIN_ERROR_MESSAGE_LENGTH = 200;
const MARKUP_PREFIX_RE = /^\s*<[!a-z?/]/i;

export interface SerializedHttpError {
    readonly name: string;
    readonly code: HttpErrorCode;
    readonly message: string;
    readonly status?: number;
    readonly correlationId?: string;
    readonly retryable: boolean;
    readonly retryAfterMs?: number;
}

export interface ExtractErrorMessageOptions {
    /**
     * When `true`, allows extracting sanitized messages from `5xx` server responses.
     * Defaults to `false` so internal server diagnostics (e.g. SQL errors or stack
     * traces) never leak into user-facing `error.message` (the raw payload stays in
     * `error.details`).
     */
    readonly exposeServerMessages?: boolean;
}

export interface HttpErrorContext {
    readonly method: HttpMethod;
    /**
     * Request URL sanitized for telemetry: query string and fragment are stripped
     * (`origin + pathname`, or `pathname` for relative URLs) so sensitive parameters
     * such as PII or tokens are never leaked into logs or observability backends.
     */
    readonly url: string;
    readonly durationMs: number;
}

export class HttpError extends Error {
    readonly [HTTP_ERROR_SYMBOL] = true;
    readonly code: HttpErrorCode;
    readonly status?: number;
    readonly details?: unknown;
    readonly correlationId?: string;
    readonly retryable: boolean;
    readonly retryAfterMs?: number;

    constructor(options: HttpErrorOptions) {
        super(options.message, { cause: options.cause });
        this.name = 'HttpError';
        this.code = options.code;
        this.status = options.status;
        this.details = options.details;
        this.correlationId = options.correlationId;
        this.retryable = options.retryable ?? false;
        this.retryAfterMs = options.retryAfterMs;
    }

    /**
     * Returns a new `HttpError` preserving existing metadata (`code`, `status`,
     * `details`, `correlationId`, `retryable`, `retryAfterMs`, `cause`) with selected
     * fields overridden. Safer than `{ ...error }`, which drops non-enumerable `Error`
     * properties such as `message` and `cause`.
     */
    with(overrides: Partial<HttpErrorOptions>): HttpError {
        return new HttpError({
            code: overrides.code ?? this.code,
            message: overrides.message ?? this.message,
            status: 'status' in overrides ? overrides.status : this.status,
            details: 'details' in overrides ? overrides.details : this.details,
            correlationId: 'correlationId' in overrides ? overrides.correlationId : this.correlationId,
            retryable: overrides.retryable ?? this.retryable,
            retryAfterMs: 'retryAfterMs' in overrides ? overrides.retryAfterMs : this.retryAfterMs,
            cause: 'cause' in overrides ? overrides.cause : (this.cause ?? this),
        });
    }

    /**
     * Returns a log-safe JSON representation including `message` (which is
     * non-enumerable on `Error`) while excluding raw `details` and `cause` to
     * avoid leaking backend PII or stack internals into structured logs.
     */
    toJSON(): SerializedHttpError {
        return {
            name: this.name,
            code: this.code,
            message: this.message,
            ...(this.status !== undefined ? { status: this.status } : {}),
            ...(this.correlationId !== undefined ? { correlationId: this.correlationId } : {}),
            retryable: this.retryable,
            ...(this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}),
        };
    }
}

export function isHttpError(error: unknown): error is HttpError {
    return (
        error instanceof HttpError ||
        (typeof error === 'object' &&
            error !== null &&
            HTTP_ERROR_SYMBOL in error &&
            (error as Record<symbol, unknown>)[HTTP_ERROR_SYMBOL] === true)
    );
}

/**
 * Parses an HTTP `Retry-After` header (either non-negative integer seconds or
 * an RFC 9110 HTTP-date) into a non-negative millisecond delay.
 */
export function parseRetryAfterMs(headerValue: string | null): number | undefined {
    if (!headerValue) {
        return undefined;
    }

    const trimmed = headerValue.trim();
    if (/^\d+$/.test(trimmed)) {
        return Number(trimmed) * 1_000;
    }

    const timestamp = Date.parse(trimmed);
    if (!Number.isNaN(timestamp)) {
        return Math.max(0, timestamp - Date.now());
    }

    return undefined;
}

function sanitizeErrorMessageText(value: string): string | undefined {
    const trimmed = value.trim();
    if (trimmed.length === 0 || MARKUP_PREFIX_RE.test(trimmed)) {
        return undefined;
    }
    return trimmed.length > MAX_PLAIN_ERROR_MESSAGE_LENGTH
        ? `${trimmed.slice(0, MAX_PLAIN_ERROR_MESSAGE_LENGTH)}…`
        : trimmed;
}

/**
 * Extracts a safe, human-readable error message from common REST error envelopes
 * (including RFC 7807 Problem Details `detail`/`title` and `{ message }`).
 *
 * Security hardening:
 * - For `5xx` responses, returns a generic status message by default unless
 *   `options.exposeServerMessages` is `true`, preventing internal backend errors
 *   (e.g. SQL errors or stack traces) from leaking into UI messages.
 * - For `4xx` responses (or when `exposeServerMessages` is enabled), rejects
 *   HTML/XML markup and truncates text to 200 characters (the full raw payload
 *   always remains available in `error.details`).
 */
export function extractErrorMessage(
    payload: unknown,
    status: number,
    contentType?: string | null,
    options?: ExtractErrorMessageOptions,
): string {
    if (status >= 500 && options?.exposeServerMessages !== true) {
        return `HTTP request failed with status ${status}`;
    }

    if (typeof payload === 'string') {
        const isPlainTextAllowed =
            contentType === undefined || contentType === null || contentType.toLowerCase().includes('text/plain');

        if (isPlainTextAllowed) {
            const sanitized = sanitizeErrorMessageText(payload);
            if (sanitized) {
                return sanitized;
            }
        }

        return `HTTP request failed with status ${status}`;
    }

    if (typeof payload === 'object' && payload !== null) {
        const record = payload as Record<string, unknown>;
        for (const field of ['message', 'detail', 'error', 'title']) {
            const value = record[field];
            if (typeof value === 'string') {
                const sanitized = sanitizeErrorMessageText(value);
                if (sanitized) {
                    return sanitized;
                }
            }
        }
    }

    return `HTTP request failed with status ${status}`;
}

export function createHttpStatusError(
    raw: RawResponse,
    correlationId: string,
    options?: ExtractErrorMessageOptions,
): HttpError {
    const isServerError = raw.status >= 500;
    const isRetryable =
        raw.status === 408 || raw.status === 429 || raw.status === 502 || raw.status === 503 || raw.status === 504;
    const retryAfterMs = parseRetryAfterMs(raw.headers.get('retry-after'));

    return new HttpError({
        code: isServerError ? 'HTTP_SERVER_ERROR' : 'HTTP_CLIENT_ERROR',
        status: raw.status,
        message: extractErrorMessage(raw.data, raw.status, raw.headers.get('content-type'), options),
        details: raw.data,
        correlationId,
        retryable: isRetryable,
        retryAfterMs,
    });
}

export type HttpErrorMapper = (error: HttpError) => HttpError;

export type HttpErrorHandler = (error: HttpError, context?: HttpErrorContext) => void | Promise<void>;

/**
 * Composes multiple domain error mappers in registration order into a single
 * pipeline function. Returns `undefined` when given an empty list.
 */
export function composeErrorMappers(mappers: readonly HttpErrorMapper[]): HttpErrorMapper | undefined {
    if (mappers.length === 0) {
        return undefined;
    }
    if (mappers.length === 1) {
        return mappers[0];
    }
    const pipeline = [...mappers];
    return (initialError: HttpError): HttpError => {
        let current = initialError;
        for (const mapper of pipeline) {
            current = mapper(current);
        }
        return current;
    };
}

/**
 * Composes multiple side-effect error observers sequentially with isolated
 * error boundaries so a failing observer never prevents sibling handlers from
 * running. Returns `undefined` when given an empty list.
 */
export function composeErrorHandlers(handlers: readonly HttpErrorHandler[]): HttpErrorHandler | undefined {
    if (handlers.length === 0) {
        return undefined;
    }
    const pipeline = [...handlers];
    return async (error: HttpError, context?: HttpErrorContext): Promise<void> => {
        for (const handler of pipeline) {
            try {
                await handler(error, context);
            } catch {
                // Isolate individual error handlers so one broken observer
                // cannot prevent sibling handlers from running.
            }
        }
    };
}

export function normalizeUnknownError(error: unknown, correlationId?: string): HttpError {
    if (isHttpError(error)) {
        if (!error.correlationId && correlationId) {
            return error.with({ correlationId });
        }
        return error;
    }

    const message = error instanceof Error && error.message ? error.message : 'Unexpected HTTP error';
    return new HttpError({
        code: 'UNKNOWN_ERROR',
        message,
        correlationId,
        retryable: false,
        cause: error,
    });
}

/**
 * Normalizes a failure thrown by a response `parse` mapper/validator into a
 * non-retryable `PARSE_ERROR` preserving HTTP `status` and `correlationId`.
 * Passes existing `HttpError` instances through untouched.
 */
export function createParseError(
    cause: unknown,
    metadata: { readonly status?: number; readonly correlationId?: string; readonly fallbackMessage?: string } = {},
): HttpError {
    if (isHttpError(cause)) {
        return cause;
    }

    return new HttpError({
        code: 'PARSE_ERROR',
        status: metadata.status,
        correlationId: metadata.correlationId,
        message:
            cause instanceof Error && cause.message
                ? cause.message
                : (metadata.fallbackMessage ?? 'Failed to parse response payload'),
        retryable: false,
        cause,
    });
}
