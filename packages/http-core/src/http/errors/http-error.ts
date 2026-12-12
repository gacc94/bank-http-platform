import { HTTP_STATUS } from '../status';
import type { HttpMethod } from '../types';

/**
 * Uniform error taxonomy exposed to every consumer regardless of framework or
 * backend failure mode. Consumers never have to inspect raw `TypeError`,
 * `DOMException`, or malformed JSON errors from `fetch`.
 */
export type HttpErrorCode =
    | 'REQUEST_ERROR'
    | 'NETWORK_ERROR'
    | 'TIMEOUT_ERROR'
    | 'ABORTED_ERROR'
    | 'HTTP_CLIENT_ERROR'
    | 'HTTP_SERVER_ERROR'
    | 'PARSE_ERROR'
    | 'UNKNOWN_ERROR';

/**
 * Banking execution-outcome classification indicating what is known about
 * whether the remote server processed the operation:
 *
 * - `'not_sent'`  — failed client-side before network dispatch (URL/header/body
 *                   validation, missing Web Crypto, pre-dispatch abort). Safe to fix/retry.
 * - `'unknown'`   — request may have reached/executed on the server (timeout,
 *                   network drop, in-flight abort, HTTP 408, or any 5xx other
 *                   than 501/503 such as 500/502/504/520/524). For non-idempotent
 *                   writes without an `Idempotency-Key`, prompt the user to verify
 *                   before retrying.
 * - `'rejected'`  — server deterministically rejected the request (4xx except 408,
 *                   plus 501 and 503). Operation was not executed.
 * - `'succeeded'` — server returned 2xx, so the operation succeeded, but the
 *                   response body was unreadable or rejected by `options.parse`.
 */
export type HttpErrorOutcome = 'not_sent' | 'unknown' | 'rejected' | 'succeeded';

export interface HttpErrorOptions<TReason extends string = string> {
    code: HttpErrorCode;
    message: string;
    status?: number;
    outcome?: HttpErrorOutcome;
    /** Domain-level error code populated by `errorMapper` (e.g. `'INSUFFICIENT_FUNDS'`). */
    reason?: TReason;
    details?: unknown;
    correlationId?: string;
    /** Server-generated trace/request identifier extracted from response headers (e.g. `X-Request-Id`). */
    serverRequestId?: string;
    retryable?: boolean;
    /** Parsed delay in milliseconds derived from an HTTP `Retry-After` response header, if present. */
    retryAfterMs?: number;
    cause?: unknown;
}

// Branded with `Symbol.for` so `isHttpError()` stays reliable across ESM/CJS
// boundaries or multiple module evaluations where `instanceof` alone can fail.
const HTTP_ERROR_SYMBOL = Symbol.for('@bank-http/core.http-error');

export interface SerializedHttpError<TReason extends string = string> {
    readonly name: string;
    readonly code: HttpErrorCode;
    readonly message: string;
    readonly status?: number;
    readonly outcome?: HttpErrorOutcome;
    readonly reason?: TReason;
    readonly correlationId?: string;
    readonly serverRequestId?: string;
    readonly retryable: boolean;
    readonly retryAfterMs?: number;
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
    /** Populated when an `errorMapper` threw while transforming this error. */
    readonly mapperError?: unknown;
}

export type HttpErrorMapper = (error: HttpError) => HttpError;

export type HttpErrorHandler = (error: HttpError, context?: HttpErrorContext) => void | Promise<void>;

export class HttpError<TReason extends string = string> extends Error {
    readonly [HTTP_ERROR_SYMBOL] = true;
    readonly code: HttpErrorCode;
    readonly status?: number;
    readonly outcome?: HttpErrorOutcome;
    readonly reason?: TReason;
    declare readonly details?: unknown;
    readonly correlationId?: string;
    readonly serverRequestId?: string;
    readonly retryable: boolean;
    readonly retryAfterMs?: number;

    constructor(options: HttpErrorOptions<TReason>) {
        super(options.message, { cause: options.cause });
        this.name = 'HttpError';
        this.code = options.code;
        this.status = options.status;
        this.outcome = options.outcome;
        this.reason = options.reason;
        this.correlationId = options.correlationId;
        this.serverRequestId = options.serverRequestId;
        this.retryable = options.retryable ?? false;
        this.retryAfterMs = options.retryAfterMs;

        // Define `details` as non-enumerable (like `Error.prototype.message`) so
        // structured loggers that copy enumerable properties (e.g. Pino
        // `stdSerializers.err`) never accidentally exfiltrate raw backend payloads/PII.
        Object.defineProperty(this, 'details', {
            value: options.details,
            enumerable: false,
            writable: false,
            configurable: true,
        });
    }

    /**
     * Returns a new `HttpError` preserving existing metadata (`code`, `status`,
     * `outcome`, `reason`, `details`, `correlationId`, `serverRequestId`,
     * `retryable`, `retryAfterMs`, `cause`) and original `stack` with selected
     * fields overridden. Safer than `{ ...error }`, which drops non-enumerable
     * `Error` properties such as `message`, `details`, and `cause`.
     */
    with<TNextReason extends string = TReason>(
        overrides: Partial<HttpErrorOptions<TNextReason>>,
    ): HttpError<TNextReason> {
        const next = new HttpError<TNextReason>({
            code: overrides.code ?? this.code,
            message: overrides.message ?? this.message,
            status: 'status' in overrides ? overrides.status : this.status,
            outcome: 'outcome' in overrides ? overrides.outcome : this.outcome,
            reason: ('reason' in overrides ? overrides.reason : this.reason) as TNextReason | undefined,
            details: 'details' in overrides ? overrides.details : this.details,
            correlationId: 'correlationId' in overrides ? overrides.correlationId : this.correlationId,
            serverRequestId: 'serverRequestId' in overrides ? overrides.serverRequestId : this.serverRequestId,
            retryable: overrides.retryable ?? this.retryable,
            retryAfterMs: 'retryAfterMs' in overrides ? overrides.retryAfterMs : this.retryAfterMs,
            cause: 'cause' in overrides ? overrides.cause : (this.cause ?? this),
        });
        if (this.stack !== undefined) {
            next.stack = this.stack;
        }
        return next;
    }

    /**
     * Returns a log-safe JSON representation including `message` (which is
     * non-enumerable on `Error`) while excluding raw `details` and `cause` to
     * avoid leaking backend PII or stack internals into structured logs.
     */
    toJSON(): SerializedHttpError<TReason> {
        return {
            name: this.name,
            code: this.code,
            message: this.message,
            ...(this.status !== undefined ? { status: this.status } : {}),
            ...(this.outcome !== undefined ? { outcome: this.outcome } : {}),
            ...(this.reason !== undefined ? { reason: this.reason } : {}),
            ...(this.correlationId !== undefined ? { correlationId: this.correlationId } : {}),
            ...(this.serverRequestId !== undefined ? { serverRequestId: this.serverRequestId } : {}),
            retryable: this.retryable,
            ...(this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}),
        };
    }
}

export function isHttpError<TReason extends string = string>(error: unknown): error is HttpError<TReason> {
    return (
        error instanceof HttpError ||
        (typeof error === 'object' &&
            error !== null &&
            HTTP_ERROR_SYMBOL in error &&
            (error as Record<symbol, unknown>)[HTTP_ERROR_SYMBOL] === true)
    );
}

/** Returns `true` when `error` is an `HttpError` with an authentication/authorization status (`401` or `403`). */
export function isAuthError<TReason extends string = string>(error: unknown): error is HttpError<TReason> {
    return (
        isHttpError<TReason>(error) &&
        (error.status === HTTP_STATUS.UNAUTHORIZED || error.status === HTTP_STATUS.FORBIDDEN)
    );
}

/** Returns `true` when `error` is an `HttpError` with a client validation status (`400` or `422`). */
export function isValidationError<TReason extends string = string>(error: unknown): error is HttpError<TReason> {
    return (
        isHttpError<TReason>(error) &&
        (error.status === HTTP_STATUS.BAD_REQUEST || error.status === HTTP_STATUS.UNPROCESSABLE_ENTITY)
    );
}
