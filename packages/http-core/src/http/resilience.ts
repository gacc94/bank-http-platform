import { hasHeaderCaseInsensitive } from '../utils/headers';
import { HttpError, isHttpError } from './errors';
import type { HttpMethod, RetryConfig } from './types';

const IDEMPOTENT_METHODS = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 5_000;

export function isIdempotentMethod(method: HttpMethod): boolean {
    return IDEMPOTENT_METHODS.has(method);
}

/**
 * Banking safety: non-idempotent requests (`POST`/`PATCH`) without an explicit
 * `Idempotency-Key` have an unknown server outcome on transport or gateway
 * failures, so `retryable` is cleared to prevent unsafe UI retry prompts.
 */
export function withUnknownOutcomeSafety(
    error: HttpError,
    method: HttpMethod,
    headers: Record<string, string>,
): HttpError {
    if (!isIdempotentMethod(method) && !hasHeaderCaseInsensitive(headers, 'idempotency-key') && error.retryable) {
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
