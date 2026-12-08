import { HttpError, isHttpError } from './errors.js';
import type { HttpMethod, RetryConfig } from './types.js';

const IDEMPOTENT_METHODS = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 5_000;

export function isIdempotentMethod(method: HttpMethod): boolean {
    return IDEMPOTENT_METHODS.has(method);
}

/**
 * Executes an async transport operation with bounded exponential backoff.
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

            const delayMs = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
            attempt += 1;
            await waitWithAbort(delayMs, signal);
        }
    }
}

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (delayMs <= 0) {
        return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(
                new HttpError({
                    code: 'ABORTED_ERROR',
                    message: 'Request was aborted while waiting to retry',
                    retryable: false,
                    cause: signal.reason,
                }),
            );
            return;
        }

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
