import { HttpError, isHttpError } from './errors';
import type { HttpMethod, RetryConfig } from './types';

const IDEMPOTENT_METHODS = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 5_000;

export function isIdempotentMethod(method: HttpMethod): boolean {
    return IDEMPOTENT_METHODS.has(method);
}

/**
 * Computes the bounded backoff delay before the next retry attempt.
 *
 * - Gives priority to server-provided `Retry-After` (`error.retryAfterMs`), capped by `maxDelayMs`.
 * - Otherwise applies capped exponential backoff with optional full jitter (`jitter: true` by default)
 *   to prevent synchronized client retries (*thundering herd*) when a backend recovers.
 */
export function computeRetryDelayMs(
    error: HttpError,
    attempt: number,
    baseDelayMs: number,
    maxDelayMs: number,
    jitter: boolean,
): number {
    if (error.retryAfterMs !== undefined) {
        return Math.min(Math.max(0, error.retryAfterMs), maxDelayMs);
    }

    const exponentialCap = Math.min(Math.max(0, baseDelayMs) * 2 ** attempt, maxDelayMs);
    if (exponentialCap <= 0) {
        return 0;
    }

    return jitter ? Math.round(Math.random() * exponentialCap) : exponentialCap;
}

/**
 * Executes an async transport operation with bounded exponential backoff,
 * full jitter, and `Retry-After` header support.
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

            const delayMs = computeRetryDelayMs(error, attempt, baseDelayMs, maxDelayMs, jitter);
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
