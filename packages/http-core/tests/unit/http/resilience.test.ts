import { describe, expect, it, vi } from 'vitest';

import { computeRetryDelayMs } from '../../../src/http/resilience';
import {
    HttpError,
    RETRYABLE_STATUSES,
    executeWithRetry,
    inferStatusOutcome,
    isIdempotentMethod,
    isRetryableErrorCode,
    isRetryableStatus,
    parseRetryAfterMs,
    withUnknownOutcomeSafety,
    type HttpMethod,
} from '../../../src/index';

describe('isIdempotentMethod', () => {
    it.each<HttpMethod>(['GET', 'PUT', 'DELETE'])('returns true for idempotent method %s', (method) => {
        const result = isIdempotentMethod(method);

        expect(result).toBe(true);
    });

    it.each<HttpMethod>(['POST', 'PATCH'])('returns false for non-idempotent %s method', (method) => {
        const result = isIdempotentMethod(method);

        expect(result).toBe(false);
    });
});

describe('withUnknownOutcomeSafety', () => {
    it('clears retryable on non-idempotent methods without Idempotency-Key and preserves it otherwise', () => {
        const retryableError = new HttpError({
            code: 'TIMEOUT_ERROR',
            message: 'Timed out',
            retryable: true,
        });

        const results = {
            postWithoutKey: withUnknownOutcomeSafety(retryableError, 'POST', {}).retryable,
            patchWithoutKey: withUnknownOutcomeSafety(retryableError, 'PATCH', {}).retryable,
            postWithKey: withUnknownOutcomeSafety(retryableError, 'POST', { 'idempotency-key': 'k-1' }).retryable,
            getWithoutKey: withUnknownOutcomeSafety(retryableError, 'GET', {}).retryable,
        };

        expect(results).toEqual({
            postWithoutKey: false,
            patchWithoutKey: false,
            postWithKey: true,
            getWithoutKey: true,
        });
    });

    it('always clears retryable when outcome is succeeded or not_sent regardless of method or Idempotency-Key', () => {
        const succeeded = new HttpError({
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            message: 'Invalid response format',
            retryable: true,
        });
        const notSent = new HttpError({
            code: 'REQUEST_ERROR',
            outcome: 'not_sent',
            message: 'Invalid request',
            retryable: true,
        });

        const results = {
            getSucceeded: withUnknownOutcomeSafety(succeeded, 'GET', {}).retryable,
            postKeySucceeded: withUnknownOutcomeSafety(succeeded, 'POST', { 'Idempotency-Key': 'k-1' }).retryable,
            getNotSent: withUnknownOutcomeSafety(notSent, 'GET', {}).retryable,
        };

        expect(results).toEqual({
            getSucceeded: false,
            postKeySucceeded: false,
            getNotSent: false,
        });
    });
});

describe('centralized retryability & Retry-After helpers', () => {
    it('classifies retryable HTTP statuses and error codes from a single source of truth', () => {
        const checks = {
            statusesSize: RETRYABLE_STATUSES.size,
            s408: isRetryableStatus(408),
            s429: isRetryableStatus(429),
            s502: isRetryableStatus(502),
            s503: isRetryableStatus(503),
            s504: isRetryableStatus(504),
            s500: isRetryableStatus(500),
            timeout: isRetryableErrorCode('TIMEOUT_ERROR'),
            network: isRetryableErrorCode('NETWORK_ERROR'),
            parse: isRetryableErrorCode('PARSE_ERROR', 200),
            request: isRetryableErrorCode('REQUEST_ERROR'),
            outcome0: inferStatusOutcome(0),
            outcomeNaN: inferStatusOutcome(Number.NaN),
            outcome50: inferStatusOutcome(50),
            outcome504: inferStatusOutcome(504),
            outcome524: inferStatusOutcome(524),
            outcome600: inferStatusOutcome(600),
            outcome501: inferStatusOutcome(501),
            outcome422: inferStatusOutcome(422),
            retryAfterSec: parseRetryAfterMs('5'),
        };

        expect(checks).toEqual({
            statusesSize: 5,
            s408: true,
            s429: true,
            s502: true,
            s503: true,
            s504: true,
            s500: false,
            timeout: true,
            network: true,
            parse: false,
            request: false,
            outcome0: 'unknown',
            outcomeNaN: 'unknown',
            outcome50: 'unknown',
            outcome504: 'unknown',
            outcome524: 'unknown',
            outcome600: 'unknown',
            outcome501: 'rejected',
            outcome422: 'rejected',
            retryAfterSec: 5_000,
        });
    });
});

const unavailableOperation = async (): Promise<never> => {
    throw new HttpError({
        code: 'HTTP_SERVER_ERROR',
        status: 503,
        message: 'Unavailable',
        retryable: true,
    });
};

const slowTimeoutOperation = async (): Promise<never> => {
    throw new HttpError({
        code: 'TIMEOUT_ERROR',
        message: 'Slow',
        retryable: true,
    });
};

describe('executeWithRetry', () => {
    it('executes the operation once when no retry config is provided', async () => {
        const op = vi.fn<() => Promise<string>>().mockResolvedValue('ok');

        const result = await executeWithRetry(op, 'GET');

        expect({ result, calls: op.mock.calls.length }).toEqual({ result: 'ok', calls: 1 });
    });

    it('retries retryable errors for idempotent methods up to maxAttempts', async () => {
        let calls = 0;
        const operation = async () => {
            calls += 1;
            if (calls < 3) {
                throw new HttpError({
                    code: 'TIMEOUT_ERROR',
                    message: 'Timeout',
                    retryable: true,
                });
            }
            return 'recovered';
        };

        const result = await executeWithRetry(operation, 'GET', { maxAttempts: 2, baseDelayMs: 0 });

        expect({ result, calls }).toEqual({ result: 'recovered', calls: 3 });
    });

    it('stops retrying and throws once maxAttempts are exhausted', async () => {
        let calls = 0;
        const failingOperation = async () => {
            calls += 1;
            throw new HttpError({
                code: 'NETWORK_ERROR',
                message: 'Offline',
                retryable: true,
            });
        };

        const error = await executeWithRetry(failingOperation, 'PUT', { maxAttempts: 2, baseDelayMs: 0 }).catch(
            (err: unknown) => err,
        );

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ code: 'NETWORK_ERROR' }),
            calls: 3,
        });
    });

    it('never retries POST by default even on transient errors', async () => {
        let calls = 0;
        const failingPost = async () => {
            calls += 1;
            throw new HttpError({
                code: 'TIMEOUT_ERROR',
                message: 'Timeout',
                retryable: true,
            });
        };

        const error = await executeWithRetry(failingPost, 'POST', { maxAttempts: 3, baseDelayMs: 0 }).catch(
            (err: unknown) => err,
        );

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ code: 'TIMEOUT_ERROR' }),
            calls: 1,
        });
    });

    it('retries POST only when retryOnNonIdempotent is explicitly enabled', async () => {
        let calls = 0;
        const flakyPost = async () => {
            calls += 1;
            if (calls === 1) {
                throw new HttpError({
                    code: 'NETWORK_ERROR',
                    message: 'Flaky connection',
                    retryable: true,
                });
            }
            return 'created';
        };

        const result = await executeWithRetry(flakyPost, 'POST', {
            maxAttempts: 2,
            baseDelayMs: 0,
            retryOnNonIdempotent: true,
        });

        expect({ result, calls }).toEqual({ result: 'created', calls: 2 });
    });

    it('never retries non-retryable client errors such as HTTP 400', async () => {
        let calls = 0;
        const clientErrorOperation = async () => {
            calls += 1;
            throw new HttpError({
                code: 'HTTP_CLIENT_ERROR',
                status: 400,
                message: 'Bad request',
                retryable: false,
            });
        };

        const error = await executeWithRetry(clientErrorOperation, 'GET', { maxAttempts: 3, baseDelayMs: 0 }).catch(
            (err: unknown) => err,
        );

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ code: 'HTTP_CLIENT_ERROR', status: 400 }),
            calls: 1,
        });
    });

    it('never retries ABORTED_ERROR even when a custom shouldRetry returns true', async () => {
        let calls = 0;
        const abortedOperation = async () => {
            calls += 1;
            throw new HttpError({
                code: 'ABORTED_ERROR',
                message: 'Cancelled',
                retryable: false,
            });
        };

        const error = await executeWithRetry(abortedOperation, 'GET', {
            maxAttempts: 3,
            baseDelayMs: 0,
            shouldRetry: () => true,
        }).catch((err: unknown) => err);

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ code: 'ABORTED_ERROR' }),
            calls: 1,
        });
    });

    it('never retries outcome succeeded (201 PARSE_ERROR) or REQUEST_ERROR even when custom shouldRetry returns true', async () => {
        let parseCalls = 0;
        let requestCalls = 0;
        const succeededParseOp = async () => {
            parseCalls += 1;
            throw new HttpError({
                code: 'PARSE_ERROR',
                status: 201,
                outcome: 'succeeded',
                message: 'Invalid response format',
                retryable: false,
            });
        };
        const invalidRequestOp = async () => {
            requestCalls += 1;
            throw new HttpError({
                code: 'REQUEST_ERROR',
                outcome: 'not_sent',
                message: 'Invalid headers',
                retryable: false,
            });
        };

        await executeWithRetry(succeededParseOp, 'POST', {
            maxAttempts: 3,
            baseDelayMs: 0,
            retryOnNonIdempotent: true,
            shouldRetry: () => true,
        }).catch(() => {});
        await executeWithRetry(invalidRequestOp, 'GET', {
            maxAttempts: 3,
            baseDelayMs: 0,
            shouldRetry: () => true,
        }).catch(() => {});

        expect({ parseCalls, requestCalls }).toEqual({ parseCalls: 1, requestCalls: 1 });
    });

    it('honors a custom shouldRetry predicate with error and attempt number', async () => {
        const shouldRetry = vi.fn<(error: HttpError, attempt: number) => boolean>(() => false);

        const error = await executeWithRetry(unavailableOperation, 'GET', {
            maxAttempts: 2,
            baseDelayMs: 0,
            shouldRetry,
        }).catch((err: unknown) => err);

        expect({
            error,
            shouldRetryCalls: shouldRetry.mock.calls,
        }).toEqual({
            error: expect.objectContaining({ status: 503 }),
            shouldRetryCalls: [[expect.any(HttpError), 0]],
        });
    });

    it('rejects immediately with ABORTED_ERROR when signal is already aborted before backoff wait', async () => {
        const controller = new AbortController();
        controller.abort();

        const promise = executeWithRetry(
            slowTimeoutOperation,
            'GET',
            { maxAttempts: 2, baseDelayMs: 5_000 },
            controller.signal,
        );

        await expect(promise).rejects.toMatchObject({ code: 'ABORTED_ERROR' });
    });

    it('aborts promptly without retrying when signal fires during backoff sleep', async () => {
        const controller = new AbortController();
        let calls = 0;
        const slowOperation = async () => {
            calls += 1;
            setTimeout(() => controller.abort(), 5);
            throw new HttpError({
                code: 'TIMEOUT_ERROR',
                message: 'Slow',
                retryable: true,
            });
        };

        const error = await executeWithRetry(
            slowOperation,
            'GET',
            { maxAttempts: 2, baseDelayMs: 5_000 },
            controller.signal,
        ).catch((err: unknown) => err);

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ code: 'ABORTED_ERROR' }),
            calls: 1,
        });
    });
});

describe('computeRetryDelayMs', () => {
    it('applies full jitter bounded by the exponential cap when jitter is enabled', () => {
        const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const error = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Unavailable',
            retryable: true,
        });

        const delayMs = computeRetryDelayMs(error, 2, 200, 5_000, true);
        randomSpy.mockRestore();

        expect(delayMs).toBe(400);
    });

    it('uses deterministic capped exponential backoff when jitter is disabled', () => {
        const error = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Unavailable',
            retryable: true,
        });

        const delayMs = computeRetryDelayMs(error, 2, 200, 5_000, false);

        expect(delayMs).toBe(800);
    });

    it('honors server Retry-After within maxDelayMs and skips retry (null) when Retry-After exceeds maxDelayMs or deadline', () => {
        const withinCap = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 429,
            message: 'Rate limited',
            retryable: true,
            retryAfterMs: 1_500,
        });
        const aboveCap = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 429,
            message: 'Rate limited',
            retryable: true,
            retryAfterMs: 60_000,
        });
        const tightDeadline = Date.now() + 500;

        const delays = {
            honored: computeRetryDelayMs(withinCap, 0, 200, 5_000, true),
            aboveMaxDelay: computeRetryDelayMs(aboveCap, 0, 200, 5_000, true),
            aboveDeadline: computeRetryDelayMs(withinCap, 0, 200, 5_000, true, tightDeadline),
        };

        expect(delays).toEqual({ honored: 1_500, aboveMaxDelay: null, aboveDeadline: null });
    });

    it('returns null when exponential backoff exceeds the remaining deadline budget', () => {
        const error = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Unavailable',
            retryable: true,
        });
        const tightDeadline = Date.now() + 100;

        const delayMs = computeRetryDelayMs(error, 1, 200, 5_000, false, tightDeadline);

        expect(delayMs).toBeNull();
    });

    it('stops retrying immediately when server Retry-After exceeds maxDelayMs instead of retrying early', async () => {
        let calls = 0;
        const rateLimited = async () => {
            calls += 1;
            throw new HttpError({
                code: 'HTTP_CLIENT_ERROR',
                status: 429,
                message: 'Too many requests',
                retryable: true,
                retryAfterMs: 30_000,
            });
        };

        const error = await executeWithRetry(rateLimited, 'GET', {
            maxAttempts: 3,
            baseDelayMs: 10,
            maxDelayMs: 5_000,
        }).catch((err: unknown) => err);

        expect({ error, calls }).toEqual({
            error: expect.objectContaining({ status: 429, retryAfterMs: 30_000 }),
            calls: 1,
        });
    });
});
