import { describe, expect, it, vi } from 'vitest';

import { HttpError, executeWithRetry, isIdempotentMethod } from '../../../src/index.js';

describe('isIdempotentMethod', () => {
    it('returns true for GET, PUT, and DELETE', () => {
        expect(isIdempotentMethod('GET')).toBe(true);
        expect(isIdempotentMethod('PUT')).toBe(true);
        expect(isIdempotentMethod('DELETE')).toBe(true);
    });

    it('returns false for POST', () => {
        expect(isIdempotentMethod('POST')).toBe(false);
    });
});

describe('executeWithRetry', () => {
    it('executes the operation once when no retry config is provided', async () => {
        const op = vi.fn<() => Promise<string>>().mockResolvedValue('ok');

        const result = await executeWithRetry(op, 'GET');

        expect(result).toBe('ok');
        expect(op).toHaveBeenCalledTimes(1);
    });

    it('retries retryable errors for idempotent methods up to maxAttempts', async () => {
        let calls = 0;
        const result = await executeWithRetry(
            async () => {
                calls += 1;
                if (calls < 3) {
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        message: 'Timeout',
                        retryable: true,
                    });
                }
                return 'recovered';
            },
            'GET',
            { maxAttempts: 2, baseDelayMs: 0 },
        );

        expect(result).toBe('recovered');
        expect(calls).toBe(3);
    });

    it('stops retrying and throws once maxAttempts are exhausted', async () => {
        let calls = 0;

        await expect(
            executeWithRetry(
                async () => {
                    calls += 1;
                    throw new HttpError({
                        code: 'NETWORK_ERROR',
                        message: 'Offline',
                        retryable: true,
                    });
                },
                'PUT',
                { maxAttempts: 2, baseDelayMs: 0 },
            ),
        ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

        expect(calls).toBe(3);
    });

    it('never retries POST by default even on transient errors', async () => {
        let calls = 0;

        await expect(
            executeWithRetry(
                async () => {
                    calls += 1;
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        message: 'Timeout',
                        retryable: true,
                    });
                },
                'POST',
                { maxAttempts: 3, baseDelayMs: 0 },
            ),
        ).rejects.toMatchObject({ code: 'TIMEOUT_ERROR' });

        expect(calls).toBe(1);
    });

    it('retries POST only when retryOnNonIdempotent is explicitly enabled', async () => {
        let calls = 0;
        const result = await executeWithRetry(
            async () => {
                calls += 1;
                if (calls === 1) {
                    throw new HttpError({
                        code: 'NETWORK_ERROR',
                        message: 'Flaky connection',
                        retryable: true,
                    });
                }
                return 'created';
            },
            'POST',
            { maxAttempts: 2, baseDelayMs: 0, retryOnNonIdempotent: true },
        );

        expect(result).toBe('created');
        expect(calls).toBe(2);
    });

    it('never retries non-retryable client errors such as HTTP 400', async () => {
        let calls = 0;

        await expect(
            executeWithRetry(
                async () => {
                    calls += 1;
                    throw new HttpError({
                        code: 'HTTP_CLIENT_ERROR',
                        status: 400,
                        message: 'Bad request',
                        retryable: false,
                    });
                },
                'GET',
                { maxAttempts: 3, baseDelayMs: 0 },
            ),
        ).rejects.toMatchObject({ code: 'HTTP_CLIENT_ERROR', status: 400 });

        expect(calls).toBe(1);
    });

    it('never retries ABORTED_ERROR even when a custom shouldRetry returns true', async () => {
        let calls = 0;

        await expect(
            executeWithRetry(
                async () => {
                    calls += 1;
                    throw new HttpError({
                        code: 'ABORTED_ERROR',
                        message: 'Cancelled',
                        retryable: false,
                    });
                },
                'GET',
                { maxAttempts: 3, baseDelayMs: 0, shouldRetry: () => true },
            ),
        ).rejects.toMatchObject({ code: 'ABORTED_ERROR' });

        expect(calls).toBe(1);
    });

    it('honors a custom shouldRetry predicate with attempt number', async () => {
        const shouldRetry = vi.fn<(error: HttpError, attempt: number) => boolean>(() => false);

        await expect(
            executeWithRetry(
                async () => {
                    throw new HttpError({
                        code: 'HTTP_SERVER_ERROR',
                        status: 503,
                        message: 'Unavailable',
                        retryable: true,
                    });
                },
                'GET',
                { maxAttempts: 2, baseDelayMs: 0, shouldRetry },
            ),
        ).rejects.toMatchObject({ status: 503 });

        expect(shouldRetry).toHaveBeenCalledTimes(1);
        expect(shouldRetry).toHaveBeenCalledWith(expect.any(HttpError), 0);
    });

    it('rejects immediately when signal is already aborted before backoff wait', async () => {
        const controller = new AbortController();
        controller.abort();

        await expect(
            executeWithRetry(
                async () => {
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        message: 'Slow',
                        retryable: true,
                    });
                },
                'GET',
                { maxAttempts: 2, baseDelayMs: 5_000 },
                controller.signal,
            ),
        ).rejects.toMatchObject({ code: 'ABORTED_ERROR' });
    });

    it('aborts promptly when signal fires during backoff sleep', async () => {
        const controller = new AbortController();
        let calls = 0;

        const promise = executeWithRetry(
            async () => {
                calls += 1;
                setTimeout(() => controller.abort(), 5);
                throw new HttpError({
                    code: 'TIMEOUT_ERROR',
                    message: 'Slow',
                    retryable: true,
                });
            },
            'GET',
            { maxAttempts: 2, baseDelayMs: 5_000 },
            controller.signal,
        );

        await expect(promise).rejects.toMatchObject({ code: 'ABORTED_ERROR' });
        expect(calls).toBe(1);
    });
});
