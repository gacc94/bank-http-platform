import { inferStatusOutcome, isRetryableErrorCode, isRetryableStatus, parseRetryAfterMs } from '../resilience';
import { isServerErrorStatus } from '../status';
import type { RawResponse } from '../types';
import { HttpError, isHttpError, type HttpErrorOutcome } from './http-error';
import { extractErrorMessage, type ExtractErrorMessageOptions } from './messages';

const SERVER_REQUEST_ID_HEADERS = ['x-request-id', 'x-trace-id', 'traceparent'] as const;

/**
 * Extracts a server-generated request/trace identifier from standard response
 * headers (`x-request-id`, `x-trace-id`, `traceparent`) for banking support
 * correlation alongside the client-generated `correlationId`.
 */
export function extractServerRequestId(headers: Headers): string | undefined {
    for (const headerName of SERVER_REQUEST_ID_HEADERS) {
        const value = headers.get(headerName)?.trim();
        if (value) {
            return value;
        }
    }
    return undefined;
}

export function createHttpStatusError(
    raw: RawResponse,
    correlationId: string,
    options?: ExtractErrorMessageOptions,
): HttpError {
    if (raw.status === 0) {
        return new HttpError({
            code: 'NETWORK_ERROR',
            status: 0,
            outcome: 'unknown',
            message: 'Network error while communicating with service',
            details: raw.data,
            correlationId,
            serverRequestId: extractServerRequestId(raw.headers),
            retryable: isRetryableErrorCode('NETWORK_ERROR'),
        });
    }

    if (!Number.isInteger(raw.status) || raw.status < 100) {
        return new HttpError({
            code: 'UNKNOWN_ERROR',
            status: raw.status,
            outcome: 'unknown',
            message: 'Unexpected HTTP error',
            details: raw.data,
            correlationId,
            serverRequestId: extractServerRequestId(raw.headers),
            retryable: false,
        });
    }

    const isServerError = isServerErrorStatus(raw.status);

    return new HttpError({
        code: isServerError ? 'HTTP_SERVER_ERROR' : 'HTTP_CLIENT_ERROR',
        status: raw.status,
        outcome: inferStatusOutcome(raw.status),
        message: extractErrorMessage(raw.data, raw.status, raw.headers.get('content-type'), options),
        details: raw.data,
        correlationId,
        serverRequestId: extractServerRequestId(raw.headers),
        retryable: isRetryableStatus(raw.status),
        retryAfterMs: parseRetryAfterMs(raw.headers.get('retry-after')),
    });
}

export interface CreateRequestErrorMetadata {
    readonly correlationId?: string;
    readonly message?: string;
}

/**
 * Creates a non-retryable `REQUEST_ERROR` with `outcome: 'not_sent'` for
 * client-side request construction failures (URL validation, disallowed origins,
 * path traversal, malformed headers, unserializable bodies, missing Web Crypto).
 *
 * Security note: `cause.message` is forwarded only when `metadata.message` is
 * omitted, assuming `cause` comes from internal validators (`buildRequestUrl`,
 * header/body checks) whose messages never include credentials or PII. When
 * wrapping untrusted external errors, always supply an explicit safe `metadata.message`.
 */
export function createRequestError(cause: unknown, metadata: CreateRequestErrorMetadata = {}): HttpError {
    if (isHttpError(cause)) {
        const needsCorrelation = !cause.correlationId && Boolean(metadata.correlationId);
        const needsOutcome = cause.outcome === undefined;
        if (needsCorrelation || needsOutcome) {
            return cause.with({
                ...(needsCorrelation ? { correlationId: metadata.correlationId } : {}),
                ...(needsOutcome ? { outcome: 'not_sent' } : {}),
            });
        }
        return cause;
    }

    const message =
        metadata.message ?? (cause instanceof Error && cause.message ? cause.message : 'Invalid HTTP request');

    return new HttpError({
        code: 'REQUEST_ERROR',
        outcome: 'not_sent',
        message,
        correlationId: metadata.correlationId,
        retryable: false,
        cause,
    });
}

export interface NormalizeUnknownErrorOptions {
    readonly defaultOutcome?: HttpErrorOutcome;
}

/**
 * Normalizes any thrown value into an `HttpError`.
 *
 * Security hardening: raw non-`HttpError` exceptions never copy `error.message`
 * into user-facing `HttpError.message` (avoiding leaks of internal `TypeError`
 * or interceptor details); the original error is preserved on `error.cause`.
 */
export function normalizeUnknownError(
    error: unknown,
    correlationId?: string,
    options?: NormalizeUnknownErrorOptions,
): HttpError {
    if (isHttpError(error)) {
        const needsCorrelation = !error.correlationId && Boolean(correlationId);
        const needsOutcome = error.outcome === undefined && options?.defaultOutcome !== undefined;
        if (needsCorrelation || needsOutcome) {
            return error.with({
                ...(needsCorrelation ? { correlationId } : {}),
                ...(needsOutcome ? { outcome: options?.defaultOutcome } : {}),
            });
        }
        return error;
    }

    return new HttpError({
        code: 'UNKNOWN_ERROR',
        outcome: options?.defaultOutcome,
        message: 'Unexpected HTTP error',
        correlationId,
        retryable: false,
        cause: error,
    });
}

export interface CreateParseErrorMetadata {
    readonly status?: number;
    readonly correlationId?: string;
    readonly serverRequestId?: string;
    readonly outcome?: HttpErrorOutcome;
    readonly fallbackMessage?: string;
}

/**
 * Normalizes a failure thrown by a response `parse` mapper/validator into a
 * non-retryable `PARSE_ERROR` with `outcome: 'succeeded'` by default (since the
 * server already returned a 2xx response), preserving HTTP `status`,
 * `correlationId`, and `serverRequestId`.
 *
 * Security hardening: never leaks raw schema-validator text (such as Zod JSON
 * issue dumps) into user-facing `error.message`; the raw exception stays on
 * `error.cause`. Preserves existing `HttpError` instances while backfilling
 * missing `outcome`, `correlationId`, or `serverRequestId` metadata when absent.
 */
export function createParseError(cause: unknown, metadata: CreateParseErrorMetadata = {}): HttpError {
    if (isHttpError(cause)) {
        const expectedOutcome = metadata.outcome ?? 'succeeded';
        const needsStatus = cause.status === undefined && metadata.status !== undefined;
        const needsOutcome = cause.outcome === undefined;
        const needsCorrelation = !cause.correlationId && Boolean(metadata.correlationId);
        const needsServerId = !cause.serverRequestId && Boolean(metadata.serverRequestId);
        if (needsStatus || needsOutcome || needsCorrelation || needsServerId) {
            return cause.with({
                ...(needsStatus ? { status: metadata.status } : {}),
                ...(needsOutcome ? { outcome: expectedOutcome } : {}),
                ...(needsCorrelation ? { correlationId: metadata.correlationId } : {}),
                ...(needsServerId ? { serverRequestId: metadata.serverRequestId } : {}),
            });
        }
        return cause;
    }

    return new HttpError({
        code: 'PARSE_ERROR',
        status: metadata.status,
        outcome: metadata.outcome ?? 'succeeded',
        correlationId: metadata.correlationId,
        serverRequestId: metadata.serverRequestId,
        message: metadata.fallbackMessage ?? 'Invalid response format',
        retryable: false,
        cause,
    });
}
