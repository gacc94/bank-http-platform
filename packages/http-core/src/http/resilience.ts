import { hasHeaderCaseInsensitive } from '../utils/headers';
import { HttpError, isHttpError, type HttpErrorCode, type HttpErrorOutcome } from './errors/http-error';
import { HTTP_STATUS, isServerErrorStatus, isValidHttpStatus } from './status';
import type { HttpMethod, RetryConfig } from './types';

const IDEMPOTENT_METHODS = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 5_000;

/**
 * Single source of truth for HTTP status codes eligible for automatic transient retry.
 */
export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([
    HTTP_STATUS.REQUEST_TIMEOUT,
    HTTP_STATUS.TOO_MANY_REQUESTS,
    HTTP_STATUS.BAD_GATEWAY,
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    HTTP_STATUS.GATEWAY_TIMEOUT,
]);

/**
 * Server 5xx statuses that deterministically reject requests before execution
 * (`501 Not Implemented`, `503 Service Unavailable`). Every other 5xx status
 * (including `500`, `502`, `504`, `507`, and proxy/CDN codes like `520`/`524`)
 * fails closed as `outcome: 'unknown'` so banking writes are never falsely
 * treated as unexecuted.
 */
const REJECTED_SERVER_STATUSES: ReadonlySet<number> = new Set([
    HTTP_STATUS.NOT_IMPLEMENTED,
    HTTP_STATUS.SERVICE_UNAVAILABLE,
]);

export function isIdempotentMethod(method: HttpMethod): boolean {
    return IDEMPOTENT_METHODS.has(method);
}

/** Returns `true` when `status` is a transient HTTP status eligible for retry. */
export function isRetryableStatus(status: number): boolean {
    return RETRYABLE_STATUSES.has(status);
}

/**
 * Centralized retryability predicate combining transport error codes and HTTP status codes.
 */
export function isRetryableErrorCode(code: HttpErrorCode, status?: number): boolean {
    if (code === 'NETWORK_ERROR' || code === 'TIMEOUT_ERROR') {
        return true;
    }
    if ((code === 'HTTP_CLIENT_ERROR' || code === 'HTTP_SERVER_ERROR') && status !== undefined) {
        return isRetryableStatus(status);
    }
    return false;
}

/**
 * Classifies server execution outcome for a non-OK HTTP response status
 * using a fail-closed banking policy:
 *
 * - Non-HTTP or invalid statuses (`!Number.isInteger(status) || status < 100`,
 *   including `NaN` and XHR/custom-adapter `status: 0`), `408 Request Timeout`,
 *   and any `>= 500` status other than `501` / `503` (including `500`, `502`,
 *   `504`, `507`, `520`, `524`) report `'unknown'`.
 * - Deterministic `4xx` statuses (except `408`), `501`, and `503` report `'rejected'`.
 */
export function inferStatusOutcome(status: number): HttpErrorOutcome {
    if (!isValidHttpStatus(status) || status === HTTP_STATUS.REQUEST_TIMEOUT) {
        return 'unknown';
    }
    if (isServerErrorStatus(status)) {
        return REJECTED_SERVER_STATUSES.has(status) ? 'rejected' : 'unknown';
    }
    return 'rejected';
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

/**
 * Banking safety guard enforcing retryability invariants:
 *
 * - Errors with `outcome: 'succeeded'` (e.g. `PARSE_ERROR` on a 201 write) or
 *   `outcome: 'not_sent'` (e.g. `REQUEST_ERROR`) are never retryable.
 * - Non-idempotent requests (`POST`/`PATCH`) without an explicit `Idempotency-Key`
 *   have an unknown server outcome on transport/gateway failures, so `retryable`
 *   is forced to `false` to prevent unsafe UI retry prompts and duplicate writes.
 */
export function withUnknownOutcomeSafety(
    error: HttpError,
    method: HttpMethod,
    headers: Record<string, string>,
): HttpError {
    if (!error.retryable) {
        return error;
    }
    if (error.outcome === 'succeeded' || error.outcome === 'not_sent') {
        return error.with({ retryable: false });
    }
    if (!isIdempotentMethod(method) && !hasHeaderCaseInsensitive(headers, 'idempotency-key')) {
        return error.with({ retryable: false });
    }
    return error;
}

/**
 * Computes the bounded backoff delay before the next retry attempt, or returns
 * `null` when retrying would violate the server's `Retry-After` window or
 * exceed the remaining `deadlineAt` budget.
 *
 * - If the server sent `Retry-After` (`error.retryAfterMs`) and it exceeds
 *   `maxDelayMs` or the remaining `deadlineAt` budget, returns `null` so the
 *   client surfaces the `429`/`503` immediately instead of retrying prematurely.
 * - Otherwise applies capped exponential backoff with optional full jitter
 *   (`jitter: true` by default) to prevent *thundering herd* retries, also
 *   returning `null` if the computed delay would exceed `deadlineAt`.
 */
export function computeRetryDelayMs(
    error: HttpError,
    attempt: number,
    baseDelayMs: number,
    maxDelayMs: number,
    jitter: boolean,
    deadlineAt?: number,
): number | null {
    if (error.retryAfterMs !== undefined) {
        const requested = Math.max(0, error.retryAfterMs);
        if (requested > maxDelayMs) {
            return null;
        }
        if (deadlineAt !== undefined && Date.now() + requested >= deadlineAt) {
            return null;
        }
        return requested;
    }

    const exponentialCap = Math.min(Math.max(0, baseDelayMs) * 2 ** attempt, maxDelayMs);
    const delayMs = exponentialCap <= 0 ? 0 : jitter ? Math.round(Math.random() * exponentialCap) : exponentialCap;
    if (deadlineAt !== undefined && Date.now() + delayMs >= deadlineAt) {
        return null;
    }

    return delayMs;
}

/**
 * Executes an async transport operation with bounded exponential backoff,
 * full jitter, and strict `Retry-After` header compliance.
 *
 * Banking safety invariant: non-idempotent methods (`POST`) are never retried
 * unless `retry.retryOnNonIdempotent` is explicitly set to `true`, preventing
 * duplicate transactions when a timeout occurs after the server processed the
 * original payload.
 */
export async function executeWithRetry<T>(
    operation: () => Promise<T>,
    method: HttpMethod,
    config?: RetryConfig,
    signal?: AbortSignal,
    deadlineAt?: number,
): Promise<T> {
    const maxAttempts = Math.max(0, config?.maxAttempts ?? 0);
    const canRetryMethod = isIdempotentMethod(method) || config?.retryOnNonIdempotent === true;

    if (maxAttempts === 0 || !canRetryMethod) {
        return operation();
    }

    const baseDelayMs = config?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    const maxDelayMs = config?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
    const jitter = config?.jitter ?? true;

    let attempt = 0;

    while (true) {
        try {
            return await operation();
        } catch (error) {
            const shouldRetry =
                attempt < maxAttempts &&
                isHttpError(error) &&
                error.code !== 'ABORTED_ERROR' &&
                error.code !== 'REQUEST_ERROR' &&
                error.outcome !== 'succeeded' &&
                (config?.shouldRetry ? config.shouldRetry(error, attempt) : error.retryable);

            if (!shouldRetry) {
                throw error;
            }

            const delayMs = computeRetryDelayMs(error, attempt, baseDelayMs, maxDelayMs, jitter, deadlineAt);
            if (delayMs === null) {
                throw error;
            }

            attempt += 1;
            await waitWithAbort(delayMs, signal);
        }
    }
}

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
        return Promise.reject(
            new HttpError({
                code: 'ABORTED_ERROR',
                outcome: 'unknown',
                message: 'Request was aborted while waiting to retry',
                retryable: false,
                cause: signal.reason,
            }),
        );
    }

    if (delayMs <= 0) {
        return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(
                new HttpError({
                    code: 'ABORTED_ERROR',
                    outcome: 'unknown',
                    message: 'Request was aborted while waiting to retry',
                    retryable: false,
                    cause: signal?.reason,
                }),
            );
        };

        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, delayMs);

        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
