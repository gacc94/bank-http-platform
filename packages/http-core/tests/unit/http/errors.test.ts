import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
    HttpError,
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    createParseError,
    createProblemDetailsMapper,
    createRequestError,
    extractErrorMessage,
    finalizeError,
    isAuthError,
    isHttpError,
    isValidationError,
    normalizeUnknownError,
    problemDetailsMapper,
    safe,
    type SafeResult,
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

    it('creates an immutable updated copy via error.with() preserving metadata, stack, and cause', () => {
        const rootCause = new Error('upstream timeout');
        const original = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            outcome: 'rejected',
            reason: 'UPSTREAM_MAINTENANCE',
            message: 'Service Unavailable',
            details: { region: 'pe-1' },
            correlationId: 'corr-503',
            serverRequestId: 'srv-503',
            retryable: true,
            cause: rootCause,
        });

        const mapped = original.with({ message: 'Servicio temporalmente no disponible' });

        expect({
            isDistinctInstance: mapped !== original,
            isHttpError: isHttpError(mapped),
            code: mapped.code,
            status: mapped.status,
            outcome: mapped.outcome,
            reason: mapped.reason,
            message: mapped.message,
            details: mapped.details,
            correlationId: mapped.correlationId,
            serverRequestId: mapped.serverRequestId,
            retryable: mapped.retryable,
            cause: mapped.cause,
            stackPreserved: mapped.stack === original.stack,
        }).toEqual({
            isDistinctInstance: true,
            isHttpError: true,
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            outcome: 'rejected',
            reason: 'UPSTREAM_MAINTENANCE',
            message: 'Servicio temporalmente no disponible',
            details: { region: 'pe-1' },
            correlationId: 'corr-503',
            serverRequestId: 'srv-503',
            retryable: true,
            cause: rootCause,
            stackPreserved: true,
        });
    });

    it('defines details as non-enumerable so loggers copying enumerable keys never leak raw backend payloads', () => {
        const error = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Validation failed',
            details: { customerDni: '12345678', accountNumber: '191-00001234' },
        });

        const keys = Object.keys(error);
        const copied = { ...error } as Record<string, unknown>;

        expect({
            inObjectKeys: keys.includes('details'),
            inSpreadCopy: 'details' in copied,
            directlyReadable: error.details,
        }).toEqual({
            inObjectKeys: false,
            inSpreadCopy: false,
            directlyReadable: { customerDni: '12345678', accountNumber: '191-00001234' },
        });
    });

    it('serializes to log-safe JSON via toJSON() including outcome, reason, and serverRequestId while omitting raw details', () => {
        const error = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            outcome: 'rejected',
            reason: 'CORE_UNAVAILABLE',
            message: 'HTTP request failed with status 503',
            details: { sql: 'ORA-00942', customerDni: '12345678' },
            correlationId: 'corr-json-1',
            serverRequestId: 'srv-trace-9',
            retryable: true,
            retryAfterMs: 2_000,
            cause: new Error('internal stack'),
        });

        const parsed = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;

        expect(parsed).toEqual({
            name: 'HttpError',
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            outcome: 'rejected',
            reason: 'CORE_UNAVAILABLE',
            message: 'HTTP request failed with status 503',
            correlationId: 'corr-json-1',
            serverRequestId: 'srv-trace-9',
            retryable: true,
            retryAfterMs: 2_000,
        });
    });

    it('identifies auth (401/403) and validation (400/422) errors via type-guard helpers', () => {
        const e401 = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 401, message: 'Unauthorized' });
        const e403 = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 403, message: 'Forbidden' });
        const e400 = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 400, message: 'Bad Request' });
        const e422 = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 422, message: 'Unprocessable' });
        const e500 = new HttpError({ code: 'HTTP_SERVER_ERROR', status: 500, message: 'Server error' });

        const checks = {
            auth401: isAuthError(e401),
            auth403: isAuthError(e403),
            auth400: isAuthError(e400),
            authRaw: isAuthError(new Error('401')),
            val400: isValidationError(e400),
            val422: isValidationError(e422),
            val500: isValidationError(e500),
        };

        expect(checks).toEqual({
            auth401: true,
            auth403: true,
            auth400: false,
            authRaw: false,
            val400: true,
            val422: true,
            val500: false,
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

    it('captures serverRequestId from X-Request-Id, X-Trace-Id, or traceparent headers', () => {
        const fromRequestId = createHttpStatusError(
            { status: 400, ok: false, headers: new Headers({ 'X-Request-Id': 'req-srv-1' }), data: null },
            'corr-1',
        );
        const fromTraceId = createHttpStatusError(
            { status: 502, ok: false, headers: new Headers({ 'X-Trace-Id': 'trace-2' }), data: null },
            'corr-2',
        );
        const fromTraceparent = createHttpStatusError(
            {
                status: 500,
                ok: false,
                headers: new Headers({ traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' }),
                data: null,
            },
            'corr-3',
        );

        expect({
            fromRequestId: fromRequestId.serverRequestId,
            fromTraceId: fromTraceId.serverRequestId,
            fromTraceparent: fromTraceparent.serverRequestId,
        }).toEqual({
            fromRequestId: 'req-srv-1',
            fromTraceId: 'trace-2',
            fromTraceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        });
    });

    it('classifies outcome fail-closed as unknown for 408 and non-501/503 5xx statuses (including 507/520/524)', () => {
        const outcomes = {
            s400: createHttpStatusError({ status: 400, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s422: createHttpStatusError({ status: 422, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s408: createHttpStatusError({ status: 408, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s500: createHttpStatusError({ status: 500, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s501: createHttpStatusError({ status: 501, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s502: createHttpStatusError({ status: 502, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s503: createHttpStatusError({ status: 503, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s504: createHttpStatusError({ status: 504, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s507: createHttpStatusError({ status: 507, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s520: createHttpStatusError({ status: 520, ok: false, headers: new Headers(), data: null }, 'c').outcome,
            s524: createHttpStatusError({ status: 524, ok: false, headers: new Headers(), data: null }, 'c').outcome,
        };

        expect(outcomes).toEqual({
            s400: 'rejected',
            s422: 'rejected',
            s408: 'unknown',
            s500: 'unknown',
            s501: 'rejected',
            s502: 'unknown',
            s503: 'rejected',
            s504: 'unknown',
            s507: 'unknown',
            s520: 'unknown',
            s524: 'unknown',
        });
    });

    it('classifies non-HTTP status 0 as retryable NETWORK_ERROR and invalid statuses (< 100 / NaN) as UNKNOWN_ERROR with outcome unknown', () => {
        const fromZero = createHttpStatusError({ status: 0, ok: false, headers: new Headers(), data: null }, 'c-0');
        const fromNaN = createHttpStatusError(
            { status: Number.NaN, ok: false, headers: new Headers(), data: { secret: 'raw' } },
            'c-nan',
        );

        expect({
            zeroCode: fromZero.code,
            zeroOutcome: fromZero.outcome,
            zeroRetryable: fromZero.retryable,
            nanCode: fromNaN.code,
            nanOutcome: fromNaN.outcome,
            nanRetryable: fromNaN.retryable,
            nanMessage: fromNaN.message,
        }).toEqual({
            zeroCode: 'NETWORK_ERROR',
            zeroOutcome: 'unknown',
            zeroRetryable: true,
            nanCode: 'UNKNOWN_ERROR',
            nanOutcome: 'unknown',
            nanRetryable: false,
            nanMessage: 'Unexpected HTTP error',
        });
    });
});

describe('createRequestError', () => {
    it('wraps client-side request validation failures into non-retryable REQUEST_ERROR with outcome not_sent', () => {
        const cause = new TypeError('Path traversal segment ("..") is not allowed in request path.');

        const error = createRequestError(cause, { correlationId: 'corr-req-err' });

        expect({
            code: error.code,
            outcome: error.outcome,
            retryable: error.retryable,
            message: error.message,
            correlationId: error.correlationId,
            cause: error.cause,
        }).toEqual({
            code: 'REQUEST_ERROR',
            outcome: 'not_sent',
            retryable: false,
            message: 'Path traversal segment ("..") is not allowed in request path.',
            correlationId: 'corr-req-err',
            cause,
        });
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

    it('wraps native Error instances into UNKNOWN_ERROR with a generic message while preserving cause', () => {
        const cause = new Error('refresh failed: invalid_grant');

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
            message: 'Unexpected HTTP error',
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

    it('isolates individual throwing mappers so earlier mappings survive and subsequent mappers still run', () => {
        const mapperErrors: unknown[] = [];
        const boom = new Error('second mapper crashed');
        const composed = composeErrorMappers(
            [
                (error) => error.with({ reason: 'INSUFFICIENT_FUNDS' }),
                () => {
                    throw boom;
                },
                (error) => error.with({ message: `Friendly: ${error.reason}` }),
            ],
            { onMapperError: (err) => void mapperErrors.push(err) },
        );
        const input = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 422, message: 'Raw' });

        const result = composed?.(input);

        expect({
            reason: result?.reason,
            message: result?.message,
            mapperErrors,
        }).toEqual({
            reason: 'INSUFFICIENT_FUNDS',
            message: 'Friendly: INSUFFICIENT_FUNDS',
            mapperErrors: [boom],
        });
    });
});

describe('composeErrorHandlers', () => {
    it('returns undefined when given an empty list', () => {
        const composed = composeErrorHandlers([]);

        expect(composed).toBeUndefined();
    });

    it('runs all error handlers concurrently while isolating synchronous and async failures', async () => {
        const events: string[] = [];
        const composed = composeErrorHandlers([
            () => {
                events.push('first');
                throw new Error('sync observer failure');
            },
            vi.fn<(error: HttpError) => Promise<void>>(async (error) => {
                events.push(`async:${error.status}`);
                await new Promise((resolve) => setTimeout(resolve, 25));
                events.push('slow-finished');
                throw new Error('async observer failure');
            }),
            vi.fn<(error: HttpError) => void>((error) => {
                events.push(`third:${error.message}`);
            }),
        ]);
        const input = new HttpError({ code: 'HTTP_CLIENT_ERROR', status: 401, message: 'Expired' });

        await composed?.(input);

        expect(events).toEqual(['first', 'async:401', 'third:Expired', 'slow-finished']);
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
    it('wraps raw parser exceptions into non-retryable PARSE_ERROR with generic message, outcome succeeded, and cause', () => {
        const cause = new Error('[{"code":"invalid_type","path":["balance"]}]');

        const error = createParseError(cause, {
            status: 201,
            correlationId: 'corr-parse-1',
            serverRequestId: 'srv-parse-1',
        });

        expect({
            code: error.code,
            status: error.status,
            outcome: error.outcome,
            correlationId: error.correlationId,
            serverRequestId: error.serverRequestId,
            message: error.message,
            retryable: error.retryable,
            cause: error.cause,
        }).toEqual({
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            correlationId: 'corr-parse-1',
            serverRequestId: 'srv-parse-1',
            message: 'Invalid response format',
            retryable: false,
            cause,
        });
    });

    it('returns existing HttpError instances untouched when they already carry outcome and correlationId', () => {
        const existing = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            correlationId: 'corr-existing',
            message: 'Domain validation failed',
        });

        const result = createParseError(existing, { status: 200, correlationId: 'corr-ignored' });

        expect(result).toBe(existing);
    });

    it('backfills outcome succeeded, correlationId, and serverRequestId when parse throws an HttpError lacking them', () => {
        const thrown = new HttpError({
            code: 'PARSE_ERROR',
            message: 'Custom schema violation',
        });

        const result = createParseError(thrown, {
            status: 201,
            correlationId: 'corr-parse-backfill',
            serverRequestId: 'srv-parse-backfill',
        });

        expect({
            code: result.code,
            status: result.status,
            message: result.message,
            outcome: result.outcome,
            correlationId: result.correlationId,
            serverRequestId: result.serverRequestId,
        }).toEqual({
            code: 'PARSE_ERROR',
            status: 201,
            message: 'Custom schema violation',
            outcome: 'succeeded',
            correlationId: 'corr-parse-backfill',
            serverRequestId: 'srv-parse-backfill',
        });
    });
});

describe('finalizeError', () => {
    it('re-enforces non-retryable safety and authoritative outcome after errorMapper runs', () => {
        const raw = new HttpError({
            code: 'TIMEOUT_ERROR',
            outcome: 'unknown',
            message: 'Timed out',
            retryable: true,
        });

        const result = finalizeError(raw, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-fin-1',
            dispatched: true,
            errorMapper: (err) => err.with({ message: 'Mapped', retryable: true, outcome: 'rejected' }),
        });

        expect({
            retryable: result.error.retryable,
            outcome: result.error.outcome,
            message: result.error.message,
        }).toEqual({
            retryable: false,
            outcome: 'unknown',
            message: 'Mapped',
        });
    });

    it('evaluates wasAborted from the original normalized error before errorMapper can alter its code', () => {
        const aborted = new HttpError({
            code: 'ABORTED_ERROR',
            outcome: 'not_sent',
            message: 'Cancelled',
            retryable: false,
        });

        const result = finalizeError(aborted, {
            method: 'GET',
            headers: {},
            correlationId: 'corr-fin-2',
            dispatched: false,
            errorMapper: (err) => err.with({ code: 'UNKNOWN_ERROR', message: 'Reclassified' }),
        });

        expect({ wasAborted: result.wasAborted, mappedCode: result.error.code }).toEqual({
            wasAborted: true,
            mappedCode: 'UNKNOWN_ERROR',
        });
    });

    it('captures mapperError from a failing composed mapper while preserving sibling mapper output', () => {
        const boom = new Error('mapper bug');
        const composed = composeErrorMappers([
            (err) => err.with({ reason: 'DAILY_LIMIT_EXCEEDED' }),
            () => {
                throw boom;
            },
        ]);
        const input = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            message: 'Limit exceeded',
        });

        const result = finalizeError(input, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-fin-3',
            dispatched: true,
            errorMapper: composed,
        });

        expect({
            reason: result.error.reason,
            mapperError: result.mapperError,
        }).toEqual({
            reason: 'DAILY_LIMIT_EXCEEDED',
            mapperError: boom,
        });
    });

    it('preserves outcome not_sent when deadline promotion wraps a pre-dispatch ABORTED_ERROR', () => {
        const preDispatchAbort = new HttpError({
            code: 'ABORTED_ERROR',
            outcome: 'not_sent',
            message: 'Request was aborted before dispatch',
            retryable: false,
        });

        const result = finalizeError(preDispatchAbort, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-deadline-pre',
            deadlineTimedOut: true,
            deadlineMs: 50,
            dispatched: true,
        });

        expect({
            code: result.error.code,
            outcome: result.error.outcome,
            wasAborted: result.wasAborted,
            retryable: result.error.retryable,
        }).toEqual({
            code: 'TIMEOUT_ERROR',
            outcome: 'not_sent',
            wasAborted: false,
            retryable: false,
        });
    });

    it('propagates mapperError from nested composeErrorMappers pipelines while keeping valid sibling mappings', () => {
        const innerCrash = new Error('nested mapper failed');
        const inner = composeErrorMappers([
            (err) => err.with({ reason: 'ACCOUNT_BLOCKED' }),
            () => {
                throw innerCrash;
            },
        ]);
        const outer = composeErrorMappers([inner!, (err) => err.with({ message: `Cuenta bloqueada (${err.reason})` })]);
        const input = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 403,
            outcome: 'rejected',
            message: 'Forbidden',
        });

        const result = finalizeError(input, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-nested',
            dispatched: true,
            errorMapper: outer,
        });

        expect({
            reason: result.error.reason,
            message: result.error.message,
            mapperError: result.mapperError,
        }).toEqual({
            reason: 'ACCOUNT_BLOCKED',
            message: 'Cuenta bloqueada (ACCOUNT_BLOCKED)',
            mapperError: innerCrash,
        });
    });

    it('defaults outcome to succeeded when a post-2xx error is finalized without an explicit outcome', () => {
        const raw = new Error('post-response interceptor bug');

        const result = finalizeError(raw, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-post-201',
            dispatched: true,
            responseStatus: 201,
            serverRequestId: 'srv-post-201',
        });

        expect({
            code: result.error.code,
            outcome: result.error.outcome,
            serverRequestId: result.error.serverRequestId,
            retryable: result.error.retryable,
        }).toEqual({
            code: 'UNKNOWN_ERROR',
            outcome: 'succeeded',
            serverRequestId: 'srv-post-201',
            retryable: false,
        });
    });

    it('allows monotonic outcome refinement (rejected -> succeeded) while blocking unsafe downgrades (succeeded -> rejected)', () => {
        const conflict409 = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 409,
            outcome: 'rejected',
            message: 'Duplicate',
        });
        const parse201 = new HttpError({
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            message: 'Invalid response format',
        });

        const refined = finalizeError(conflict409, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: (err) => err.with({ outcome: 'succeeded', reason: 'DUPLICATE_REQUEST' }),
        });
        const downgraded = finalizeError(parse201, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: (err) => err.with({ outcome: 'rejected', retryable: true }),
        });

        expect({
            refinedOutcome: refined.error.outcome,
            refinedReason: refined.error.reason,
            downgradedOutcome: downgraded.error.outcome,
            downgradedRetryable: downgraded.error.retryable,
        }).toEqual({
            refinedOutcome: 'succeeded',
            refinedReason: 'DUPLICATE_REQUEST',
            downgradedOutcome: 'succeeded',
            downgradedRetryable: false,
        });
    });

    it('preserves status, outcome succeeded, and serverRequestId when deadline promotion wraps a mid-body 201 ABORTED_ERROR', () => {
        const midBodyAbort = new HttpError({
            code: 'ABORTED_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-body-201',
            message: 'Response body could not be read',
            retryable: false,
        });

        const result = finalizeError(midBodyAbort, {
            method: 'POST',
            headers: {},
            correlationId: 'corr-deadline-201',
            deadlineTimedOut: true,
            deadlineMs: 50,
            dispatched: true,
        });

        expect({
            code: result.error.code,
            status: result.error.status,
            outcome: result.error.outcome,
            serverRequestId: result.error.serverRequestId,
            retryable: result.error.retryable,
            wasAborted: result.wasAborted,
        }).toEqual({
            code: 'TIMEOUT_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-body-201',
            retryable: false,
            wasAborted: false,
        });
    });

    it('permits refining outcome unknown to succeeded only when valid server status (>= 100) evidence exists (blocks on timeout and status 0)', () => {
        const timeoutNoResponse = new HttpError({
            code: 'TIMEOUT_ERROR',
            outcome: 'unknown',
            message: 'Timed out',
            retryable: true,
        });
        const networkStatusZero = new HttpError({
            code: 'NETWORK_ERROR',
            status: 0,
            outcome: 'unknown',
            message: 'Network error while communicating with service',
            retryable: true,
        });
        const server500WithBody = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            outcome: 'unknown',
            message: 'HTTP request failed with status 500',
            details: { code: 'ALREADY_COMMITTED' },
            retryable: false,
        });

        const fromTimeout = finalizeError(timeoutNoResponse, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: (err) => err.with({ outcome: 'succeeded' }),
        });
        const fromStatusZero = finalizeError(networkStatusZero, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: (err) => err.with({ outcome: 'succeeded' }),
        });
        const fromServer500 = finalizeError(server500WithBody, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: (err) => err.with({ outcome: 'succeeded', reason: 'ALREADY_COMMITTED' }),
        });

        expect({
            timeoutOutcome: fromTimeout.error.outcome,
            timeoutRetryable: fromTimeout.error.retryable,
            statusZeroOutcome: fromStatusZero.error.outcome,
            statusZeroRetryable: fromStatusZero.error.retryable,
            server500Outcome: fromServer500.error.outcome,
            server500Reason: fromServer500.error.reason,
        }).toEqual({
            timeoutOutcome: 'unknown',
            timeoutRetryable: false,
            statusZeroOutcome: 'unknown',
            statusZeroRetryable: false,
            server500Outcome: 'succeeded',
            server500Reason: 'ALREADY_COMMITTED',
        });
    });

    it('accepts an errorMapper array directly in ErrorPipelineContext with left-to-right isolated execution', () => {
        const boom = new Error('second mapper failed');
        const input = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            message: 'Raw',
        });

        const result = finalizeError(input, {
            method: 'POST',
            headers: {},
            dispatched: true,
            errorMapper: [
                (err) => err.with({ reason: 'INSUFFICIENT_FUNDS' }),
                () => {
                    throw boom;
                },
                (err) => err.with({ message: `Mapped: ${err.reason}` }),
            ],
        });

        expect({
            reason: result.error.reason,
            message: result.error.message,
            mapperError: result.mapperError,
        }).toEqual({
            reason: 'INSUFFICIENT_FUNDS',
            message: 'Mapped: INSUFFICIENT_FUNDS',
            mapperError: boom,
        });
    });
});

type BankReason = 'INSUFFICIENT_FUNDS' | 'DAILY_LIMIT_EXCEEDED' | 'ACCOUNT_BLOCKED';

describe('typed HttpError<TReason>', () => {
    it('narrows reason across HttpError<TReason>, error.with(), and type-guard helpers', () => {
        const candidate: unknown = new HttpError<BankReason>({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            reason: 'INSUFFICIENT_FUNDS',
            message: 'Saldo insuficiente',
        });

        const narrowed = isHttpError<BankReason>(candidate) ? candidate.with({ message: 'Actualizado' }) : undefined;

        expectTypeOf(narrowed?.reason).toEqualTypeOf<BankReason | undefined>();
    });
});

describe('problemDetailsMapper & createProblemDetailsMapper', () => {
    it('extracts symbolic reason from RFC 9457 code or errorCode fields', () => {
        const fromCode = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Saldo insuficiente',
            details: { type: 'about:blank', status: 422, code: 'INSUFFICIENT_FUNDS', detail: 'Saldo insuficiente' },
        });
        const fromErrorCode = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 409,
            message: 'Duplicate',
            details: { errorCode: 'DUPLICATE_REQUEST' },
        });

        const mapped = {
            code: problemDetailsMapper(fromCode).reason,
            errorCode: problemDetailsMapper(fromErrorCode).reason,
        };

        expect(mapped).toEqual({
            code: 'INSUFFICIENT_FUNDS',
            errorCode: 'DUPLICATE_REQUEST',
        });
    });

    it('falls back to RFC 9457 type URI slug (stripping query PII), normalizes it, and ignores about:blank', () => {
        const mapper = createProblemDetailsMapper({
            normalizeReason: (raw) => raw.toUpperCase().replaceAll('-', '_'),
        });
        const fromTypeUrl = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Insufficient funds',
            details: { type: 'https://api.bank.local/problems/insufficient-funds?dni=12345678' },
        });
        const fromAboutBlank = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 400,
            message: 'Bad request',
            details: { type: 'about:blank', detail: 'Invalid input' },
        });

        const mapped = {
            fromTypeUrl: mapper(fromTypeUrl).reason,
            fromAboutBlank: mapper(fromAboutBlank).reason,
        };

        expect(mapped).toEqual({
            fromTypeUrl: 'INSUFFICIENT_FUNDS',
            fromAboutBlank: undefined,
        });
    });

    it('rejects non-symbolic prose/HTML payloads and preserves an existing error.reason untouched', () => {
        const withProseCode = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            message: 'HTTP request failed with status 500',
            details: { code: 'ORA-00942: table BANK.TX does not exist <script>' },
        });
        const alreadyMapped = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            reason: 'EXISTING_REASON',
            message: 'Already mapped',
            details: { code: 'OTHER_CODE' },
        });
        const noStatusNetwork = new HttpError({
            code: 'NETWORK_ERROR',
            message: 'Offline',
            details: { code: 'SHOULD_NOT_MAP' },
        });
        const statusZeroNetwork = new HttpError({
            code: 'NETWORK_ERROR',
            status: 0,
            message: 'Network error while communicating with service',
            details: { code: 'SHOULD_NOT_MAP_ZERO' },
        });

        const mapped = {
            prose: problemDetailsMapper(withProseCode).reason,
            existing: problemDetailsMapper(alreadyMapped).reason,
            network: problemDetailsMapper(noStatusNetwork).reason,
            statusZero: problemDetailsMapper(statusZeroNetwork).reason,
        };

        expect(mapped).toEqual({
            prose: undefined,
            existing: 'EXISTING_REASON',
            network: undefined,
            statusZero: undefined,
        });
    });
});

describe('safe()', () => {
    it('returns { ok: true, data, error: undefined } when the promise fulfills', async () => {
        const result: SafeResult<{ id: string }> = await safe(Promise.resolve({ id: 'tx-1' }));

        expect(result).toEqual({
            ok: true,
            data: { id: 'tx-1' },
            error: undefined,
        });
    });

    it('returns { ok: false, data: undefined, error: HttpError } preserving HttpError metadata and normalizing raw rejections', async () => {
        const httpFailure = new HttpError<BankReason>({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            reason: 'DAILY_LIMIT_EXCEEDED',
            message: 'Limit exceeded',
        });
        const rawFailure = new Error('unexpected boom');

        const fromHttp = await safe<string, BankReason>(Promise.reject(httpFailure));
        const fromRaw = await safe<string>(Promise.reject(rawFailure));

        expect({
            fromHttpOk: fromHttp.ok,
            fromHttpError: fromHttp.error,
            fromRawOk: fromRaw.ok,
            fromRawCode: fromRaw.error?.code,
            fromRawMessage: fromRaw.error?.message,
            fromRawCause: fromRaw.error?.cause,
        }).toEqual({
            fromHttpOk: false,
            fromHttpError: httpFailure,
            fromRawOk: false,
            fromRawCode: 'UNKNOWN_ERROR',
            fromRawMessage: 'Unexpected HTTP error',
            fromRawCause: rawFailure,
        });
    });
});
