import { describe, expect, it, vi } from 'vitest';

import { createParseError } from '../../../src/http/errors';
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

        const result = isHttpError(error);

        expect(result).toBe(true);
    });

    it('returns true for symbol-branded errors coming from another module realm', () => {
        const crossRealmError = {
            [Symbol.for('@bank-http/core.http-error')]: true,
            code: 'TIMEOUT_ERROR',
            message: 'Timed out',
            retryable: true,
        };

        const result = isHttpError(crossRealmError);

        expect(result).toBe(true);
    });

    it.each([new Error('generic'), 'error-string', null])('returns false for non-HttpError value %p', (candidate) => {
        const result = isHttpError(candidate);

        expect(result).toBe(false);
    });

    it('creates an immutable updated copy via error.with() preserving metadata and cause', () => {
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

        expect({
            isDistinctInstance: mapped !== original,
            isHttpError: isHttpError(mapped),
            code: mapped.code,
            status: mapped.status,
            message: mapped.message,
            details: mapped.details,
            correlationId: mapped.correlationId,
            retryable: mapped.retryable,
            cause: mapped.cause,
        }).toEqual({
            isDistinctInstance: true,
            isHttpError: true,
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Servicio temporalmente no disponible',
            details: { region: 'pe-1' },
            correlationId: 'corr-503',
            retryable: true,
            cause: rootCause,
        });
    });

    it('serializes to log-safe JSON via toJSON() including message and omitting raw details', () => {
        const error = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'HTTP request failed with status 503',
            details: { sql: 'ORA-00942', customerDni: '12345678' },
            correlationId: 'corr-json-1',
            retryable: true,
            retryAfterMs: 2_000,
            cause: new Error('internal stack'),
        });

        const parsed = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;

        expect(parsed).toEqual({
            name: 'HttpError',
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'HTTP request failed with status 503',
            correlationId: 'corr-json-1',
            retryable: true,
            retryAfterMs: 2_000,
        });
    });
});

describe('extractErrorMessage', () => {
    it('prefers message field from JSON error envelopes', () => {
        const payload = { message: 'Validation failed', detail: 'Ignored' };

        const message = extractErrorMessage(payload, 400);

        expect(message).toBe('Validation failed');
    });

    it('extracts detail field from RFC 7807 Problem Details payloads', () => {
        const payload = { detail: 'Insufficient balance' };

        const message = extractErrorMessage(payload, 422);

        expect(message).toBe('Insufficient balance');
    });

    it.each([
        [{ error: 'Token expired' }, 401, 'Token expired'],
        [{ title: 'Account locked' }, 423, 'Account locked'],
    ])('extracts fallback text field from %o', (payload, status, expected) => {
        const message = extractErrorMessage(payload, status);

        expect(message).toBe(expected);
    });

    it('masks internal 5xx backend diagnostics by default while preserving raw details in createHttpStatusError', () => {
        const raw = {
            status: 500,
            ok: false,
            headers: new Headers({ 'content-type': 'application/json' }),
            data: { message: 'ORA-00942: table BANK.TX does not exist' },
        };

        const error = createHttpStatusError(raw, 'corr-ora');

        expect({ message: error.message, details: error.details }).toEqual({
            message: 'HTTP request failed with status 500',
            details: { message: 'ORA-00942: table BANK.TX does not exist' },
        });
    });

    it('exposes sanitized 5xx messages when exposeServerMessages is explicitly enabled', () => {
        const payload = { title: 'Service Unavailable' };

        const message = extractErrorMessage(payload, 503, 'application/json', { exposeServerMessages: true });

        expect(message).toBe('Service Unavailable');
    });

    it('trims and returns non-empty plain string payloads on 4xx responses', () => {
        const payload = '  Invalid account format  ';

        const message = extractErrorMessage(payload, 400, 'text/plain; charset=utf-8');

        expect(message).toBe('Invalid account format');
    });

    it('truncates excessively long text/plain error payloads to 200 characters', () => {
        const longText = 'A'.repeat(250);

        const message = extractErrorMessage(longText, 400, 'text/plain');

        expect(message).toBe(`${'A'.repeat(200)}…`);
    });

    it('falls back to status-based message for HTML error pages instead of leaking markup into error.message', () => {
        const htmlBody = '<html><body><h1>502 Bad Gateway</h1><script>alert(1)</script></body></html>';

        const message = extractErrorMessage(htmlBody, 502, 'text/html');

        expect(message).toBe('HTTP request failed with status 502');
    });

    it('falls back to status-based message when lenient non-OK JSON response yields raw HTML string', () => {
        const raw = {
            status: 502,
            ok: false,
            headers: new Headers({ 'content-type': 'application/json' }),
            data: '<html>502 Bad Gateway</html>',
        };

        const error = createHttpStatusError(raw, 'corr-502');

        expect({ message: error.message, details: error.details }).toEqual({
            message: 'HTTP request failed with status 502',
            details: '<html>502 Bad Gateway</html>',
        });
    });

    it('truncates excessively long JSON error fields to 200 characters while keeping full payload in details', () => {
        const stackTrace = 'StackFrame '.repeat(40);
        const raw = {
            status: 422,
            ok: false,
            headers: new Headers({ 'content-type': 'application/json' }),
            data: { error: stackTrace },
        };

        const error = createHttpStatusError(raw, 'corr-422');

        expect({
            messageLength: error.message.length,
            endsWithEllipsis: error.message.endsWith('…'),
            details: error.details,
        }).toEqual({
            messageLength: 201,
            endsWithEllipsis: true,
            details: { error: stackTrace },
        });
    });

    it('rejects HTML markup inside JSON error fields and falls back to safe status message', () => {
        const payload = { message: '<div><b>Bad Request</b></div>' };

        const message = extractErrorMessage(payload, 400);

        expect(message).toBe('HTTP request failed with status 400');
    });

    it.each([
        [null, 500, 'HTTP request failed with status 500'],
        [{ message: '   ' }, 404, 'HTTP request failed with status 404'],
    ])('falls back to status-based message for empty payload %p', (payload, status, expected) => {
        const message = extractErrorMessage(payload, status);

        expect(message).toBe(expected);
    });
});

describe('createHttpStatusError', () => {
    it('classifies 4xx responses as non-retryable HTTP_CLIENT_ERROR with correlation and details', () => {
        const raw = { status: 400, ok: false, headers: new Headers(), data: { message: 'Bad amount' } };

        const error = createHttpStatusError(raw, 'corr-400');

        expect(error).toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 400,
            retryable: false,
            correlationId: 'corr-400',
            details: { message: 'Bad amount' },
        });
    });

    it('marks HTTP 408 Request Timeout as retryable HTTP_CLIENT_ERROR', () => {
        const raw = { status: 408, ok: false, headers: new Headers(), data: null };

        const error = createHttpStatusError(raw, 'corr-408');

        expect(error).toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 408,
            retryable: true,
        });
    });

    it('marks HTTP 429 Too Many Requests as retryable HTTP_CLIENT_ERROR', () => {
        const raw = { status: 429, ok: false, headers: new Headers(), data: null };

        const error = createHttpStatusError(raw, 'corr-429');

        expect(error).toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 429,
            retryable: true,
        });
    });

    it('marks transient gateway 503 responses as retryable HTTP_SERVER_ERROR', () => {
        const raw = { status: 503, ok: false, headers: new Headers(), data: null };

        const error = createHttpStatusError(raw, 'corr-503');

        expect(error).toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            retryable: true,
        });
    });

    it('marks HTTP 500 Internal Server Error as non-retryable by default', () => {
        const raw = { status: 500, ok: false, headers: new Headers(), data: null };

        const error = createHttpStatusError(raw, 'corr-500');

        expect(error).toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            retryable: false,
        });
    });

    it('parses numeric Retry-After seconds header into retryAfterMs and preserves it across error.with()', () => {
        const raw = {
            status: 429,
            ok: false,
            headers: new Headers({ 'Retry-After': '3' }),
            data: null,
        };

        const error = createHttpStatusError(raw, 'corr-429').with({ message: 'Too many attempts' });

        expect({ retryAfterMs: error.retryAfterMs, message: error.message }).toEqual({
            retryAfterMs: 3_000,
            message: 'Too many attempts',
        });
    });

    it('parses HTTP-date Retry-After header into a bounded non-negative millisecond delay', () => {
        const futureDate = new Date(Date.now() + 2_000).toUTCString();
        const raw = {
            status: 503,
            ok: false,
            headers: new Headers({ 'Retry-After': futureDate }),
            data: null,
        };

        const error = createHttpStatusError(raw, 'corr-503');

        expect(error.retryAfterMs !== undefined && error.retryAfterMs >= 500 && error.retryAfterMs <= 3_000).toBe(true);
    });

    it('ignores invalid Retry-After header values safely', () => {
        const raw = {
            status: 503,
            ok: false,
            headers: new Headers({ 'Retry-After': 'not-a-valid-delay' }),
            data: null,
        };

        const error = createHttpStatusError(raw, 'corr-503');

        expect(error.retryAfterMs).toBeUndefined();
    });
});

describe('normalizeUnknownError', () => {
    it('returns the original HttpError untouched when it already carries a correlationId', () => {
        const original = new HttpError({
            code: 'PARSE_ERROR',
            message: 'Invalid JSON',
            correlationId: 'corr-existing',
        });

        const normalized = normalizeUnknownError(original, 'corr-fallback');

        expect(normalized).toBe(original);
    });

    it('attaches the fallback correlationId onto a new HttpError copy when lacking one', () => {
        const original = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 401,
            message: 'Token expired',
            details: { reason: 'expired' },
            retryable: false,
        });

        const normalized = normalizeUnknownError(original, 'corr-req-1');

        expect({
            isDistinctInstance: normalized !== original,
            code: normalized.code,
            status: normalized.status,
            message: normalized.message,
            details: normalized.details,
            correlationId: normalized.correlationId,
            retryable: normalized.retryable,
        }).toEqual({
            isDistinctInstance: true,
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

        expect({
            code: normalized.code,
            retryable: normalized.retryable,
            message: normalized.message,
            correlationId: normalized.correlationId,
            cause: normalized.cause,
        }).toEqual({
            code: 'UNKNOWN_ERROR',
            retryable: false,
            message: 'Socket reset',
            correlationId: 'corr-1',
            cause,
        });
    });

    it('wraps non-Error thrown values into UNKNOWN_ERROR with a fallback message', () => {
        const unknownFailure = { unexpected: true };

        const normalized = normalizeUnknownError(unknownFailure, 'corr-2');

        expect(normalized).toMatchObject({
            code: 'UNKNOWN_ERROR',
            retryable: false,
            message: 'Unexpected HTTP error',
            correlationId: 'corr-2',
        });
    });
});

const mapMessageToMapped = (error: HttpError): HttpError => error.with({ message: 'mapped' });

describe('composeErrorMappers', () => {
    it('returns undefined when given an empty list', () => {
        const composed = composeErrorMappers([]);

        expect(composed).toBeUndefined();
    });

    it('returns the single mapper directly without extra wrapping', () => {
        const composed = composeErrorMappers([mapMessageToMapped]);

        expect(composed).toBe(mapMessageToMapped);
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
        const composed = composeErrorHandlers([]);

        expect(composed).toBeUndefined();
    });

    it('runs all error handlers sequentially while isolating synchronous and async failures', async () => {
        const events: string[] = [];
        const composed = composeErrorHandlers([
            () => {
                events.push('first');
                throw new Error('sync observer failure');
            },
            vi.fn<(error: HttpError) => Promise<void>>(async (error) => {
                events.push(`async:${error.status}`);
                throw new Error('async observer failure');
            }),
            vi.fn<(error: HttpError) => void>((error) => {
                events.push(`third:${error.message}`);
            }),
        ]);
        const input = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 401, message: 'Expired' });

        await composed?.(input);

        expect(events).toEqual(['first', 'async:401', 'third:Expired']);
    });

    it('forwards optional HttpErrorContext to every composed error handler', async () => {
        const received: unknown[] = [];
        const composed = composeErrorHandlers([(_error, context) => void received.push(context)]);
        const input = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 400, message: 'Bad' });
        const context = { method: 'POST' as const, url: 'http://bank.local/api/movements', durationMs: 42 };

        await composed?.(input, context);

        expect(received).toEqual([context]);
    });
});

describe('createParseError', () => {
    it('wraps raw parser exceptions into non-retryable PARSE_ERROR preserving status, correlationId, and cause', () => {
        const cause = new Error('Expected string for accountId');

        const error = createParseError(cause, { status: 200, correlationId: 'corr-parse-1' });

        expect({
            code: error.code,
            status: error.status,
            correlationId: error.correlationId,
            message: error.message,
            retryable: error.retryable,
            cause: error.cause,
        }).toEqual({
            code: 'PARSE_ERROR',
            status: 200,
            correlationId: 'corr-parse-1',
            message: 'Expected string for accountId',
            retryable: false,
            cause,
        });
    });

    it('returns existing HttpError instances untouched', () => {
        const existing = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Domain validation failed',
        });

        const result = createParseError(existing, { status: 200, correlationId: 'corr-ignored' });

        expect(result).toBe(existing);
    });
});
