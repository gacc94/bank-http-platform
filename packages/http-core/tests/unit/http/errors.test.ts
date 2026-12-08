import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    extractErrorMessage,
    isHttpError,
    normalizeUnknownError,
} from '../../../src/index';

describe('isHttpError', () => {
    it('returns true for HttpError instances', () => {
        const error = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 400,
            message: 'Invalid account',
        });

        expect(isHttpError(error)).toBe(true);
    });

    it('returns true for symbol-branded errors coming from another module realm', () => {
        const crossRealmError = {
            [Symbol.for('@bank/http-core.http-error')]: true,
            code: 'TIMEOUT_ERROR',
            message: 'Timed out',
            retryable: true,
        };

        expect(isHttpError(crossRealmError)).toBe(true);
    });

    it('returns false for standard Error instances and primitive values', () => {
        expect(isHttpError(new Error('generic'))).toBe(false);
        expect(isHttpError('error-string')).toBe(false);
        expect(isHttpError(null)).toBe(false);
    });

    it('creates an updated copy via error.with() while preserving metadata and non-enumerable cause', () => {
        const rootCause = new Error('upstream timeout');
        const original = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Service Unavailable',
            details: { region: 'pe-1' },
            correlationId: 'corr-503',
            retryable: true,
            cause: rootCause,
        });

        const mapped = original.with({ message: 'Servicio temporalmente no disponible' });

        expect(mapped).not.toBe(original);
        expect(isHttpError(mapped)).toBe(true);
        expect(mapped).toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Servicio temporalmente no disponible',
            details: { region: 'pe-1' },
            correlationId: 'corr-503',
            retryable: true,
        });
        expect(mapped.cause).toBe(rootCause);
    });
});

describe('extractErrorMessage', () => {
    it('prefers message field from JSON error envelopes', () => {
        expect(extractErrorMessage({ message: 'Validation failed', detail: 'Ignored' }, 400)).toBe('Validation failed');
    });

    it('extracts detail field from RFC 7807 Problem Details payloads', () => {
        expect(extractErrorMessage({ detail: 'Insufficient balance' }, 422)).toBe('Insufficient balance');
    });

    it('extracts error or title fields when message and detail are absent', () => {
        expect(extractErrorMessage({ error: 'Token expired' }, 401)).toBe('Token expired');
        expect(extractErrorMessage({ title: 'Service Unavailable' }, 503)).toBe('Service Unavailable');
    });

    it('trims and returns non-empty plain string payloads', () => {
        expect(extractErrorMessage('  Gateway unavailable  ', 503)).toBe('Gateway unavailable');
    });

    it('falls back to status-based message when payload has no readable text', () => {
        expect(extractErrorMessage(null, 500)).toBe('HTTP request failed with status 500');
        expect(extractErrorMessage({ message: '   ' }, 404)).toBe('HTTP request failed with status 404');
    });
});

describe('createHttpStatusError', () => {
    it('classifies 4xx responses as non-retryable HTTP_CLIENT_ERROR', () => {
        const error = createHttpStatusError(
            { status: 400, ok: false, headers: new Headers(), data: { message: 'Bad amount' } },
            'corr-400',
        );

        expect(error.code).toBe('HTTP_CLIENT_ERROR');
        expect(error.status).toBe(400);
        expect(error.retryable).toBe(false);
        expect(error.correlationId).toBe('corr-400');
        expect(error.details).toEqual({ message: 'Bad amount' });
    });

    it('marks HTTP 429 Too Many Requests as retryable', () => {
        const error = createHttpStatusError({ status: 429, ok: false, headers: new Headers(), data: null }, 'corr-429');

        expect(error.code).toBe('HTTP_CLIENT_ERROR');
        expect(error.retryable).toBe(true);
    });

    it('marks transient gateway 502/503/504 responses as retryable HTTP_SERVER_ERROR', () => {
        const error = createHttpStatusError({ status: 503, ok: false, headers: new Headers(), data: null }, 'corr-503');

        expect(error.code).toBe('HTTP_SERVER_ERROR');
        expect(error.retryable).toBe(true);
    });

    it('marks HTTP 500 Internal Server Error as non-retryable by default', () => {
        const error = createHttpStatusError({ status: 500, ok: false, headers: new Headers(), data: null }, 'corr-500');

        expect(error.code).toBe('HTTP_SERVER_ERROR');
        expect(error.retryable).toBe(false);
    });
});

describe('normalizeUnknownError', () => {
    it('returns the original HttpError untouched when it already carries a correlationId', () => {
        const original = new HttpError({
            code: 'PARSE_ERROR',
            message: 'Invalid JSON',
            correlationId: 'corr-existing',
        });

        expect(normalizeUnknownError(original, 'corr-fallback')).toBe(original);
    });

    it('attaches the fallback correlationId when an existing HttpError lacks one', () => {
        const original = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 401,
            message: 'Token expired',
            details: { reason: 'expired' },
            retryable: false,
        });

        const normalized = normalizeUnknownError(original, 'corr-req-1');

        expect(normalized).not.toBe(original);
        expect(normalized).toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 401,
            message: 'Token expired',
            details: { reason: 'expired' },
            correlationId: 'corr-req-1',
            retryable: false,
        });
    });

    it('wraps native Error instances into UNKNOWN_ERROR preserving message and cause', () => {
        const cause = new Error('Socket reset');
        const normalized = normalizeUnknownError(cause, 'corr-1');

        expect(normalized.code).toBe('UNKNOWN_ERROR');
        expect(normalized.retryable).toBe(false);
        expect(normalized.message).toBe('Socket reset');
        expect(normalized.correlationId).toBe('corr-1');
        expect(normalized.cause).toBe(cause);
    });

    it('wraps non-Error thrown values into UNKNOWN_ERROR with a fallback message', () => {
        const normalized = normalizeUnknownError({ unexpected: true }, 'corr-2');

        expect(normalized.code).toBe('UNKNOWN_ERROR');
        expect(normalized.retryable).toBe(false);
        expect(normalized.message).toBe('Unexpected HTTP error');
        expect(normalized.correlationId).toBe('corr-2');
    });
});

const mapMessageToMapped = (error: HttpError): HttpError => error.with({ message: 'mapped' });

describe('composeErrorMappers', () => {
    it('returns undefined when given an empty list', () => {
        expect(composeErrorMappers([])).toBeUndefined();
    });

    it('returns the single mapper directly without extra wrapping', () => {
        expect(composeErrorMappers([mapMessageToMapped])).toBe(mapMessageToMapped);
    });

    it('chains multiple mappers sequentially in registration order', () => {
        const composed = composeErrorMappers([
            (error) => error.with({ message: `[DOMAIN] ${error.message}` }),
            (error) => error.with({ message: `${error.message} (mapped)` }),
        ]);

        const input = new HttpError({ code: 'HTTP_SERVER_ERROR', status: 500, message: 'Failure' });
        const result = composed?.(input);

        expect(result?.message).toBe('[DOMAIN] Failure (mapped)');
    });
});

describe('composeErrorHandlers', () => {
    it('returns undefined when given an empty list', () => {
        expect(composeErrorHandlers([])).toBeUndefined();
    });

    it('runs all error handlers sequentially and isolates synchronous and async failures', async () => {
        const events: string[] = [];
        const second = vi.fn<(error: HttpError) => Promise<void>>(async (error) => {
            events.push(`async:${error.status}`);
            throw new Error('async observer failure');
        });
        const third = vi.fn<(error: HttpError) => void>((error) => {
            events.push(`third:${error.message}`);
        });

        const composed = composeErrorHandlers([
            () => {
                events.push('first');
                throw new Error('sync observer failure');
            },
            second,
            third,
        ]);

        const input = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 401, message: 'Expired' });
        await expect(composed?.(input)).resolves.toBeUndefined();

        expect(events).toEqual(['first', 'async:401', 'third:Expired']);
    });
});
