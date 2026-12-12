import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    bindAbortSignalToClient,
    composeErrorMappers,
    createApiClient,
    isApiClient,
    isHttpResponse,
    problemDetailsMapper,
    safe,
    unwrapResponseData,
    type HttpErrorContext,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../../src/index';

const okTransport = (data: unknown = { ok: true }): HttpTransport => ({
    send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers(),
        data,
    }),
});

describe('createApiClient', () => {
    it('merges headers hierarchically: defaults < instance < per-request overrides', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { 'X-Channel': 'web', 'X-App': 'accounts' },
            correlationIdFactory: () => 'corr-fixed',
            transport,
        });

        await client.get('/accounts', { headers: { 'X-App': 'override', 'X-Trace': '1' } });

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: {
                    Accept: 'application/json',
                    'X-Correlation-Id': 'corr-fixed',
                    'X-Channel': 'web',
                    'X-App': 'override',
                    'X-Trace': '1',
                },
            }),
        );
    });

    it('overrides instance headers case-insensitively on per-request options', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { Authorization: 'Bearer instance-token' },
            correlationIdFactory: () => 'corr-fixed',
            transport,
        });

        await client.get('/accounts', { headers: { authorization: 'Bearer request-token' } });

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: {
                    Accept: 'application/json',
                    'X-Correlation-Id': 'corr-fixed',
                    authorization: 'Bearer request-token',
                },
            }),
        );
    });

    it('applies custom errorMapper and notifies global onError hook with the mapped HttpError', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 500,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Raw internal error' },
                }),
            },
            errorMapper: (err) =>
                new HttpError({
                    code: err.code,
                    status: err.status,
                    message: 'Servicio temporalmente no disponible',
                    correlationId: err.correlationId,
                }),
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            onErrorCalls: onError.mock.calls.length,
            observedMessage: onError.mock.calls[0]?.[0]?.message,
        }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_SERVER_ERROR',
                message: 'Servicio temporalmente no disponible',
            }),
            onErrorCalls: 1,
            observedMessage: 'Servicio temporalmente no disponible',
        });
    });

    it('does not invoke global onError hook when a request is intentionally aborted', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'ABORTED_ERROR',
                        message: 'Request was aborted',
                        retryable: false,
                    });
                },
            },
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({ error, onErrorCalls: onError.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'ABORTED_ERROR' }),
            onErrorCalls: 0,
        });
    });

    it('falls back to the normalized HttpError and still notifies onError when errorMapper throws', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 400,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Original failure' },
                }),
            },
            errorMapper: () => {
                throw new Error('broken mapper');
            },
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({ error, onErrorCalls: onError.mock.calls.length }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_CLIENT_ERROR',
                status: 400,
                message: 'Original failure',
            }),
            onErrorCalls: 1,
        });
    });

    it('rethrows the original HttpError even when the global onError observer throws', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 503,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Upstream unavailable' },
                }),
            },
            onError: () => {
                throw new Error('broken logger');
            },
        });

        const promise = client.get('/accounts');

        await expect(promise).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'HTTP request failed with status 503',
        });
    });

    it('rethrows the original HttpError without unhandled rejection when async onError rejects', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 503,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Upstream unavailable' },
                }),
            },
            onError: async () => {
                await Promise.resolve();
                throw new Error('async telemetry failed');
            },
        });

        const promise = client.get('/accounts');

        await expect(promise).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'HTTP request failed with status 503',
        });
    });

    it('normalizes correlationIdFactory failures with generic message, outcome not_sent, and never leaves loading active', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const factoryError = new Error('crypto unavailable');
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(),
            correlationIdFactory: () => {
                throw factoryError;
            },
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            cause: error instanceof HttpError ? error.cause : undefined,
            loading: client.loading.getSnapshot(),
            onErrorCalls: onError.mock.calls.length,
        }).toEqual({
            error: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                outcome: 'not_sent',
                message: 'Unexpected HTTP error',
            }),
            cause: factoryError,
            loading: { isLoading: false, pendingCount: 0, byKey: {} },
            onErrorCalls: 1,
        });
    });

    it('normalizes raw errors from custom HttpTransport before invoking retry.shouldRetry', async () => {
        let calls = 0;
        const transportGlitch = new TypeError('custom transport glitch');
        const shouldRetry = vi.fn<(error: HttpError, attempt: number) => boolean>(() => true);
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 1, baseDelayMs: 0, shouldRetry },
            transport: {
                send: async () => {
                    calls += 1;
                    if (calls === 1) {
                        throw transportGlitch;
                    }
                    return { status: 200, ok: true, headers: new Headers(), data: { ok: true } };
                },
            },
        });

        const res = await client.get<{ ok: boolean }>('/accounts');

        expect({
            data: res.data,
            calls,
            shouldRetryCalls: shouldRetry.mock.calls.length,
            firstRetriedError: shouldRetry.mock.calls[0]?.[0],
            firstRetriedCause: shouldRetry.mock.calls[0]?.[0]?.cause,
        }).toEqual({
            data: { ok: true },
            calls: 2,
            shouldRetryCalls: 1,
            firstRetriedError: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                outcome: 'unknown',
                message: 'Unexpected HTTP error',
            }),
            firstRetriedCause: transportGlitch,
        });
    });

    it('attaches the request correlationId when an interceptor throws an HttpError without one', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'corr-req-42',
            transport: okTransport(),
            interceptors: [
                () => {
                    throw new HttpError({
                        code: 'HTTP_CLIENT_ERROR',
                        status: 401,
                        message: 'Session expired',
                    });
                },
            ],
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            observedCorrelationId: onError.mock.calls[0]?.[0]?.correlationId,
        }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_CLIENT_ERROR',
                status: 401,
                message: 'Session expired',
                correlationId: 'corr-req-42',
            }),
            observedCorrelationId: 'corr-req-42',
        });
    });

    it('aligns response.correlationId with X-Correlation-Id configured at instance level', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'generated-id',
            headers: { 'x-correlation-id': 'configured-id' },
            transport: okTransport(),
        });

        const res = await client.get('/accounts');

        expect(res.correlationId).toBe('configured-id');
    });

    it('aligns response.correlationId with X-Correlation-Id overridden per request', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'generated-id',
            headers: { 'x-correlation-id': 'configured-id' },
            transport: okTransport(),
        });

        const res = await client.get('/accounts', { headers: { 'X-Correlation-Id': 'request-id' } });

        expect(res.correlationId).toBe('request-id');
    });

    it('aligns response.correlationId when an interceptor overrides X-Correlation-Id', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'generated-id',
            transport: okTransport(),
            interceptors: [
                (req, next) =>
                    next({
                        ...req,
                        headers: { ...req.headers, 'X-Correlation-Id': 'interceptor-id' },
                    }),
            ],
        });

        const res = await client.get('/accounts');

        expect(res.correlationId).toBe('interceptor-id');
    });

    it('preserves the request correlationId when errorMapper returns an HttpError without one', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'corr-mapped-1',
            transport: {
                send: async () => ({
                    status: 500,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Raw server error' },
                }),
            },
            errorMapper: (err) =>
                new HttpError({
                    code: err.code,
                    status: err.status,
                    message: 'Friendly banking error',
                }),
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            observedCorrelationId: onError.mock.calls[0]?.[0]?.correlationId,
        }).toEqual({
            error: expect.objectContaining({
                message: 'Friendly banking error',
                correlationId: 'corr-mapped-1',
            }),
            observedCorrelationId: 'corr-mapped-1',
        });
    });

    it('applies instance-level credentials by default', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            credentials: 'include',
            transport,
        });

        await client.get('/accounts');

        expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({ credentials: 'include' }));
    });

    it('allows overriding instance-level credentials per request', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            credentials: 'include',
            transport,
        });

        await client.get('/public/rates', { credentials: 'omit' });

        expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({ credentials: 'omit' }));
    });

    it('allows disabling instance-level retries per request via retry: false', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 503,
            ok: false,
            headers: new Headers(),
            data: null,
        });
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 3, baseDelayMs: 0 },
            transport: { send },
        });

        const error = await client.get('/accounts', { retry: false }).catch((err: unknown) => err);

        expect({ error, attempts: send.mock.calls.length }).toEqual({
            error: expect.objectContaining({ status: 503 }),
            attempts: 1,
        });
    });

    it('skips LoadingManager updates when trackLoading is false', async () => {
        const listener = vi.fn<() => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(),
        });
        client.loading.subscribe(listener);

        await client.get('/accounts', { trackLoading: false });

        expect(listener).not.toHaveBeenCalled();
    });

    it('identifies authentic and shallow-cloned HttpResponse envelopes while rejecting plain DTOs', async () => {
        const client = createApiClient({ baseUrl: 'http://bank.local/api', transport: okTransport({ id: 'acc-1' }) });
        const response = await client.get<{ id: string }>('/accounts/1');
        const plainDto = { data: 'not-a-response', status: 200, headers: {}, durationMs: 1, correlationId: 'x' };

        const checks = {
            authentic: isHttpResponse(response),
            cloned: isHttpResponse({ ...response, data: { id: 'mapped' } }),
            plainDto: isHttpResponse(plainDto),
        };

        expect(checks).toEqual({ authentic: true, cloned: true, plainDto: false });
    });

    it('unwraps HttpResponse envelopes via unwrapResponseData and returns plain values untouched', async () => {
        const client = createApiClient({ baseUrl: 'http://bank.local/api', transport: okTransport({ id: 'acc-1' }) });
        const response = await client.get<{ id: string }>('/accounts/1');
        const plainDto = { data: 'not-a-response', status: 200, headers: {}, durationMs: 1, correlationId: 'x' };

        const unwrapped = {
            fromResponse: unwrapResponseData(response),
            fromPlainDto: unwrapResponseData(plainDto),
        };

        expect(unwrapped).toEqual({
            fromResponse: { id: 'acc-1' },
            fromPlainDto: plainDto,
        });
    });

    it('propagates bound AbortSignal automatically when no per-call signal is passed', async () => {
        let capturedSignal: AbortSignal | undefined;
        const baseClient = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async (req) => {
                    capturedSignal = req.signal;
                    return { status: 200, ok: true, headers: new Headers(), data: null };
                },
            },
        });
        const defaultController = new AbortController();
        const scoped = bindAbortSignalToClient(baseClient, defaultController.signal);

        await scoped.get('/accounts');

        expect(capturedSignal).toBe(defaultController.signal);
    });

    it('combines bound AbortSignal with a per-call AbortSignal so either can abort the request', async () => {
        let capturedSignal: AbortSignal | undefined;
        const baseClient = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async (req) => {
                    capturedSignal = req.signal;
                    return { status: 200, ok: true, headers: new Headers(), data: null };
                },
            },
        });
        const defaultController = new AbortController();
        const customController = new AbortController();
        const scoped = bindAbortSignalToClient(baseClient, defaultController.signal);

        await scoped.get('/accounts', { signal: customController.signal });
        const abortedBefore = capturedSignal?.aborted;
        customController.abort();
        const abortedAfter = capturedSignal?.aborted;

        expect({ abortedBefore, abortedAfter }).toEqual({ abortedBefore: false, abortedAfter: true });
    });

    it('injects a cryptographically unique Idempotency-Key reused across retries of one POST even when correlationIdFactory is constant', async () => {
        const seenKeys: Array<string | undefined> = [];
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'fixed-session-trace',
            retry: { maxAttempts: 1, baseDelayMs: 0, retryOnNonIdempotent: true },
            transport: {
                send: async (req) => {
                    seenKeys.push(req.headers['Idempotency-Key']);
                    if (seenKeys.length === 1) {
                        return { status: 503, ok: false, headers: new Headers(), data: null };
                    }
                    return { status: 201, ok: true, headers: new Headers(), data: { id: 'mov-1' } };
                },
            },
        });

        await client.post('/movements', { amount: 100 });
        await client.post('/movements', { amount: 200 });

        expect({
            attemptCount: seenKeys.length,
            sameKeyWithinRetries: seenKeys[0] === seenKeys[1],
            distinctKeysAcrossOperations: seenKeys[0] !== seenKeys[2],
            notCorrelationId: seenKeys[0] !== 'fixed-session-trace',
        }).toEqual({
            attemptCount: 3,
            sameKeyWithinRetries: true,
            distinctKeysAcrossOperations: true,
            notCorrelationId: true,
        });
    });

    it('preserves caller-supplied Idempotency-Key case-insensitively on retryable POST requests', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 2, baseDelayMs: 0, retryOnNonIdempotent: true },
            transport,
        });

        await client.post('/movements', { amount: 50 }, { headers: { 'idempotency-key': 'client-key-99' } });

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: expect.objectContaining({ 'idempotency-key': 'client-key-99' }),
            }),
        );
    });

    it('surfaces the real 503 error immediately when exponential backoff exceeds remaining deadlineMs', async () => {
        let attempts = 0;
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            deadlineMs: 25,
            retry: { maxAttempts: 3, baseDelayMs: 200, jitter: false },
            transport: {
                send: async () => {
                    attempts += 1;
                    return { status: 503, ok: false, headers: new Headers(), data: null };
                },
            },
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({ error, attempts }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_SERVER_ERROR',
                status: 503,
            }),
            attempts: 1,
        });
    });

    it('enforces total deadlineMs while a transport attempt is in flight and rejects with TIMEOUT_ERROR', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            timeoutMs: 5_000,
            deadlineMs: 20,
            transport: {
                send: (req) =>
                    new Promise<RawResponse>((_resolve, reject) => {
                        req.signal?.addEventListener('abort', () => {
                            reject(new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted', retryable: false }));
                        });
                    }),
            },
        });

        const promise = client.get('/accounts');

        await expect(promise).rejects.toMatchObject({
            code: 'TIMEOUT_ERROR',
            retryable: false,
        });
    });

    it('preserves ABORTED_ERROR without calling onError when caller aborts before deadlineMs expires', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const controller = new AbortController();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            deadlineMs: 5_000,
            onError,
            transport: {
                send: (req) =>
                    new Promise<RawResponse>((_resolve, reject) => {
                        req.signal?.addEventListener('abort', () => {
                            reject(new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted', retryable: false }));
                        });
                    }),
            },
        });

        const pending = client.get('/accounts', { signal: controller.signal });
        controller.abort();
        const error = await pending.catch((err: unknown) => err);

        expect({ error, onErrorCalls: onError.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'ABORTED_ERROR' }),
            onErrorCalls: 0,
        });
    });

    it('transforms response data with options.parse on direct ApiClient calls', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport([{ id: 'acc-1', saldo: '320.5' }]),
        });

        const res = await client.get('/accounts', {
            parse: (raw) =>
                (raw as Array<{ id: string; saldo: string }>).map((item) => ({
                    id: item.id,
                    balance: Number(item.saldo),
                })),
        });

        expect(res.data).toEqual([{ id: 'acc-1', balance: 320.5 }]);
    });

    it('infers parsed response type via options.parse on POST requests without manual type assertions', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ id: 'mov-77', monto: '450.25' }),
        });

        const res = await client.post(
            '/movements',
            { amount: 450.25 },
            {
                parse: (raw) => {
                    const dto = raw as { id: string; monto: string };
                    return { id: dto.id, amount: Number(dto.monto) };
                },
            },
        );

        expect(res.data).toEqual({ id: 'mov-77', amount: 450.25 });
    });

    it('normalizes throwing options.parse into non-retryable PARSE_ERROR with outcome succeeded, generic message, and cause', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const parseFailure = new Error('[{"code":"invalid_type","path":["balance"]}]');
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'corr-parse-api',
            transport: {
                send: async () => ({
                    status: 201,
                    ok: true,
                    headers: new Headers({ 'x-request-id': 'srv-post-201' }),
                    data: { unexpected: true },
                }),
            },
            onError,
        });

        const error = await client
            .post(
                '/transfers',
                { amount: 100 },
                {
                    parse: () => {
                        throw parseFailure;
                    },
                },
            )
            .catch((err: unknown) => err);

        expect({
            error,
            cause: error instanceof HttpError ? error.cause : undefined,
            onErrorCalls: onError.mock.calls.length,
        }).toEqual({
            error: expect.objectContaining({
                code: 'PARSE_ERROR',
                status: 201,
                outcome: 'succeeded',
                correlationId: 'corr-parse-api',
                serverRequestId: 'srv-post-201',
                message: 'Invalid response format',
                retryable: false,
            }),
            cause: parseFailure,
            onErrorCalls: 1,
        });
    });

    it('rejects untrusted cross-origin absolute URLs as REQUEST_ERROR with outcome not_sent before dispatching transport', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { Authorization: 'Bearer secret-token' },
            transport,
        });

        const error = await client.get('https://evil.example/steal').catch((err: unknown) => err);

        expect({ error, sendCalls: (transport.send as ReturnType<typeof vi.fn>).mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'REQUEST_ERROR', outcome: 'not_sent', retryable: false }),
            sendCalls: 0,
        });
    });

    it('allows cross-origin absolute URLs explicitly listed in config.allowedOrigins', async () => {
        const transport = okTransport({ healthy: true });
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            allowedOrigins: ['https://status.bank.local'],
            transport,
        });

        const res = await client.get<{ healthy: boolean }>('https://status.bank.local/health');

        expect(res.data).toEqual({ healthy: true });
    });

    it('treats deadlineMs: Infinity as no total deadline instead of timing out immediately', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            deadlineMs: Number.POSITIVE_INFINITY,
            transport: {
                send: async () => {
                    await new Promise((resolve) => setTimeout(resolve, 15));
                    return { status: 200, ok: true, headers: new Headers(), data: { ok: true } };
                },
            },
        });

        const res = await client.get<{ ok: boolean }>('/accounts');

        expect(res.data).toEqual({ ok: true });
    });

    it('disables retries automatically for single-use ReadableStream request bodies', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 503,
            ok: false,
            headers: new Headers(),
            data: null,
        });
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 2, baseDelayMs: 0, retryOnNonIdempotent: true },
            transport: { send },
        });
        const stream = new ReadableStream();

        const error = await client.post('/uploads', stream).catch((err: unknown) => err);

        expect({ error, attempts: send.mock.calls.length }).toEqual({
            error: expect.objectContaining({ status: 503 }),
            attempts: 1,
        });
    });

    it('does not block error propagation or loading cleanup when an async onError observer hangs', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 503,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Service unavailable' },
                }),
            },
            onError: () => new Promise<void>(() => {}),
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            isLoadingAfterFailure: client.loading.getSnapshot().isLoading,
        }).toEqual({
            error: expect.objectContaining({ code: 'HTTP_SERVER_ERROR', status: 503 }),
            isLoadingAfterFailure: false,
        });
    });

    it('fails explicitly instead of falling back to Math.random when Web Crypto is unavailable for automatic Idempotency-Key', async () => {
        const cryptoSpy = vi.spyOn(globalThis, 'crypto', 'get').mockReturnValue(undefined as unknown as Crypto);
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 1, baseDelayMs: 0, retryOnNonIdempotent: true },
            transport: okTransport(),
        });

        const error = await client.post('/transfers', { amount: 500 }).catch((err: unknown) => err);
        cryptoSpy.mockRestore();

        expect(error).toMatchObject({
            code: 'REQUEST_ERROR',
            outcome: 'not_sent',
            retryable: false,
            message: expect.stringContaining('Web Crypto API'),
        });
    });

    it('marks non-idempotent POST timeout/network errors as retryable: false when no Idempotency-Key was sent', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        message: 'Request timed out',
                        details: { attempt: 1 },
                        retryable: true,
                    });
                },
            },
        });

        const error = await client.post('/transfers', { amount: 500 }).catch((err: unknown) => err);

        expect(error).toMatchObject({
            code: 'TIMEOUT_ERROR',
            retryable: false,
            details: { attempt: 1 },
        });
    });

    it('keeps retryable: true on POST timeout errors when an explicit Idempotency-Key header is present', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        message: 'Request timed out',
                        retryable: true,
                    });
                },
            },
        });

        const error = await client
            .post('/transfers', { amount: 500 }, { headers: { 'Idempotency-Key': 'tx-safe-1' } })
            .catch((err: unknown) => err);

        expect(error).toMatchObject({
            code: 'TIMEOUT_ERROR',
            retryable: true,
        });
    });

    it('blocks interceptors from redirecting requests to an origin outside allowedOrigins', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { Authorization: 'Bearer secret-token' },
            interceptors: [(req, next) => next({ ...req, url: 'https://evil.example/exfiltrate' })],
            transport,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({ error, sendCalls: (transport.send as ReturnType<typeof vi.fn>).mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'REQUEST_ERROR', outcome: 'not_sent', retryable: false }),
            sendCalls: 0,
        });
    });

    it('cleans up fallback combineAbortSignals listeners after normal completion when AbortSignal.any is unavailable', async () => {
        const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
        Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
        try {
            const client = createApiClient({
                baseUrl: 'http://bank.local/api',
                deadlineMs: 5_000,
                transport: okTransport(),
            });
            const pageController = new AbortController();
            const addSpy = vi.spyOn(pageController.signal, 'addEventListener');
            const removeSpy = vi.spyOn(pageController.signal, 'removeEventListener');

            await client.get('/accounts', { signal: pageController.signal });

            expect({
                added: addSpy.mock.calls.length,
                removed: removeSpy.mock.calls.length,
            }).toEqual({
                added: 1,
                removed: 1,
            });
        } finally {
            if (anyDescriptor) {
                Object.defineProperty(AbortSignal, 'any', anyDescriptor);
            }
        }
    });

    it('passes request context (method, url, durationMs) as the second argument to onError', async () => {
        const onError =
            vi.fn<(error: HttpError, context?: { method: string; url: string; durationMs: number }) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 400,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Invalid transfer' },
                }),
            },
            onError,
        });

        await client.post('/transfers', { amount: -1 }).catch(() => {});

        expect(onError.mock.calls[0]?.[1]).toEqual({
            method: 'POST',
            url: 'http://bank.local/api/transfers',
            durationMs: expect.any(Number),
        });
    });

    it('merges partial per-request retry overrides with instance retry defaults', async () => {
        const shouldRetry = vi.fn<() => boolean>(() => false);
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 503,
            ok: false,
            headers: new Headers(),
            data: null,
        });
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 2, baseDelayMs: 0, shouldRetry },
            transport: { send },
        });

        await client.post('/transfers', { amount: 10 }, { retry: { retryOnNonIdempotent: true } }).catch(() => {});

        expect({
            shouldRetryCalls: shouldRetry.mock.calls.length,
            attempts: send.mock.calls.length,
        }).toEqual({
            shouldRetryCalls: 1,
            attempts: 1,
        });
    });

    it('exposes client.loading as a read-only view without start()', () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(),
        });

        const hasStart = 'start' in client.loading;

        expect(hasStart).toBe(false);
    });

    it('dispatches PATCH requests via client.patch() with serialized body', async () => {
        const transport = okTransport({ id: 'acc-1', alias: 'Ahorros' });
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport,
        });

        const res = await client.patch<{ id: string; alias: string }>('/accounts/acc-1', { alias: 'Ahorros' });

        expect({
            data: res.data,
            method: (transport.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.method,
        }).toEqual({
            data: { id: 'acc-1', alias: 'Ahorros' },
            method: 'PATCH',
        });
    });

    it('exposes sanitized 5xx server messages when exposeServerMessages is enabled on client config', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            exposeServerMessages: true,
            transport: {
                send: async () => ({
                    status: 503,
                    ok: false,
                    headers: new Headers({ 'content-type': 'application/json' }),
                    data: { message: 'Maintenance window active' },
                }),
            },
        });

        const promise = client.get('/accounts');

        await expect(promise).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Maintenance window active',
        });
    });

    it('surfaces retryable: false inside interceptors for non-idempotent POST failures without Idempotency-Key', async () => {
        let seenRetryableInsideInterceptor: boolean | undefined;
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            interceptors: [
                async (req, next) => {
                    try {
                        return await next(req);
                    } catch (err) {
                        if (err instanceof HttpError) {
                            seenRetryableInsideInterceptor = err.retryable;
                        }
                        throw err;
                    }
                },
            ],
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'NETWORK_ERROR',
                        message: 'Offline',
                        retryable: true,
                    });
                },
            },
        });

        await client.post('/transfers', { amount: 100 }).catch(() => {});

        expect(seenRetryableInsideInterceptor).toBe(false);
    });

    it('strips query parameters and fragments from context.url passed to onError to avoid leaking PII', async () => {
        const onError =
            vi.fn<(error: HttpError, context?: { method: string; url: string; durationMs: number }) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 404,
                    ok: false,
                    headers: new Headers(),
                    data: { message: 'Client not found' },
                }),
            },
            onError,
        });

        await client.get('/clients#profile', { params: { dni: '12345678', token: 'secret' } }).catch(() => {});

        expect(onError.mock.calls[0]?.[1]).toEqual({
            method: 'GET',
            url: 'http://bank.local/api/clients',
            durationMs: expect.any(Number),
        });
    });

    it('preserves relative baseUrl without duplicating prefix when an interceptor appends query params', async () => {
        const transport = okTransport({ items: [] });
        const client = createApiClient({
            baseUrl: '/api',
            interceptors: [(req, next) => next({ ...req, url: `${req.url}?v=2` })],
            transport,
        });

        await client.get('/accounts');

        expect((transport.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.url).toBe('/api/accounts?v=2');
    });

    it('deduplicates headers case-insensitively after interceptors override them with different casing', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { authorization: 'Bearer old', 'x-correlation-id': 'corr-old' },
            interceptors: [
                (req, next) =>
                    next({
                        ...req,
                        headers: {
                            ...req.headers,
                            Authorization: 'Bearer refreshed',
                            'X-Correlation-Id': 'corr-new',
                        },
                    }),
            ],
            transport,
        });

        const res = await client.get('/accounts');

        expect({
            sentHeaders: (transport.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.headers,
            correlationId: res.correlationId,
        }).toEqual({
            sentHeaders: {
                Accept: 'application/json',
                Authorization: 'Bearer refreshed',
                'X-Correlation-Id': 'corr-new',
            },
            correlationId: 'corr-new',
        });
    });

    it('fails fast at createApiClient() when allowedOrigins contains a malformed entry', () => {
        const malformedOrigins = ['bank.internal'];

        const act = () =>
            createApiClient({
                baseUrl: 'http://bank.local/api',
                allowedOrigins: malformedOrigins,
                transport: okTransport(),
            });

        expect(act).toThrow('Invalid allowedOrigins entry');
    });

    it('rejects embedded credentials in request URLs without leaking credentials or query PII to error.message or onError context', async () => {
        const onError =
            vi.fn<(error: HttpError, context?: { method: string; url: string; durationMs: number }) => void>();
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport,
            onError,
        });

        const error = await client
            .get('http://alice:supersecret@bank.local/api/accounts?dni=12345678')
            .catch((err: unknown) => err);

        expect({
            sendCalls: (transport.send as ReturnType<typeof vi.fn>).mock.calls.length,
            messageContainsSecret: error instanceof Error && /alice|supersecret|12345678/.test(error.message),
            telemetryUrl: onError.mock.calls[0]?.[1]?.url,
        }).toEqual({
            sendCalls: 0,
            messageContainsSecret: false,
            telemetryUrl: 'http://bank.local/api/accounts',
        });
    });

    it('identifies ApiClient instances created by createApiClient and bindAbortSignalToClient via isApiClient', () => {
        const client = createApiClient({ baseUrl: 'http://bank.local/api', transport: okTransport() });
        const bound = bindAbortSignalToClient(client, new AbortController().signal);
        const config = { baseUrl: 'http://bank.local/api' };

        const checks = {
            fromCreate: isApiClient(client),
            fromBound: isApiClient(bound),
            fromConfig: isApiClient(config),
            fromNull: isApiClient(null),
        };

        expect(checks).toEqual({
            fromCreate: true,
            fromBound: true,
            fromConfig: false,
            fromNull: false,
        });
    });

    it('prevents errorMapper from re-enabling retryable on a POST timeout without Idempotency-Key', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'TIMEOUT_ERROR',
                        outcome: 'unknown',
                        message: 'Timed out',
                        retryable: true,
                    });
                },
            },
            errorMapper: (err) => err.with({ message: 'Verifica tus movimientos', retryable: true }),
        });

        const error = await client.post('/transfers', { amount: 250 }).catch((err: unknown) => err);

        expect(error).toMatchObject({
            code: 'TIMEOUT_ERROR',
            outcome: 'unknown',
            retryable: false,
            message: 'Verifica tus movimientos',
        });
    });

    it('never triggers onError for ABORTED_ERROR even if errorMapper reclassifies its code', async () => {
        const onError = vi.fn<(error: HttpError, context?: HttpErrorContext) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => {
                    throw new HttpError({
                        code: 'ABORTED_ERROR',
                        outcome: 'not_sent',
                        message: 'Aborted',
                        retryable: false,
                    });
                },
            },
            errorMapper: (err) => err.with({ code: 'UNKNOWN_ERROR', message: 'Mapped abort' }),
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({ error, onErrorCalls: onError.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'UNKNOWN_ERROR', message: 'Mapped abort' }),
            onErrorCalls: 0,
        });
    });

    it('preserves working composed errorMapper output and reports failing mapper via context.mapperError in a single onError call', async () => {
        const mapperCrash = new Error('second mapper exploded');
        const onError = vi.fn<(error: HttpError, context?: HttpErrorContext) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 422,
                    ok: false,
                    headers: new Headers({ 'x-request-id': 'srv-422' }),
                    data: { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds' },
                }),
            },
            errorMapper: composeErrorMappers([
                (err) => {
                    const body = err.details as { code?: string } | undefined;
                    return body?.code ? err.with({ reason: body.code }) : err;
                },
                () => {
                    throw mapperCrash;
                },
            ]),
            onError,
        });

        const error = await client.post('/transfers', { amount: 9999 }).catch((err: unknown) => err);

        expect({
            error,
            onErrorCalls: onError.mock.calls.length,
            observedMapperError: onError.mock.calls[0]?.[1]?.mapperError,
        }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_CLIENT_ERROR',
                status: 422,
                outcome: 'rejected',
                reason: 'INSUFFICIENT_FUNDS',
                serverRequestId: 'srv-422',
            }),
            onErrorCalls: 1,
            observedMapperError: mapperCrash,
        });
    });

    it('classifies an interceptor error thrown after a 201 response with outcome succeeded and serverRequestId', async () => {
        const interceptorCrash = new Error('post-response logger crash');
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            interceptors: [
                async (req, next) => {
                    await next(req);
                    throw interceptorCrash;
                },
            ],
            transport: {
                send: async () => ({
                    status: 201,
                    ok: true,
                    headers: new Headers({ 'x-request-id': 'srv-int-201' }),
                    data: { id: 'tx-1' },
                }),
            },
        });

        const error = await client.post('/transfers', { amount: 300 }).catch((err: unknown) => err);

        expect({
            error,
            cause: error instanceof HttpError ? error.cause : undefined,
        }).toEqual({
            error: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                outcome: 'succeeded',
                serverRequestId: 'srv-int-201',
                message: 'Unexpected HTTP error',
                retryable: false,
            }),
            cause: interceptorCrash,
        });
    });

    it('reports in-flight non-idempotent POST aborts to onError while suppressing pre-dispatch POST aborts', async () => {
        const onError = vi.fn<(error: HttpError, context?: HttpErrorContext) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            onError,
            transport: {
                send: async (req) => {
                    if (req.url.endsWith('/pre-abort')) {
                        throw new HttpError({
                            code: 'ABORTED_ERROR',
                            outcome: 'not_sent',
                            message: 'Aborted before dispatch',
                            retryable: false,
                        });
                    }
                    throw new HttpError({
                        code: 'ABORTED_ERROR',
                        outcome: 'unknown',
                        message: 'Aborted in flight',
                        retryable: false,
                    });
                },
            },
        });

        await client.post('/pre-abort', { amount: 10 }).catch(() => {});
        await client.post('/in-flight-abort', { amount: 10 }).catch(() => {});

        expect({
            onErrorCalls: onError.mock.calls.length,
            observedOutcome: onError.mock.calls[0]?.[0]?.outcome,
            observedUrl: onError.mock.calls[0]?.[1]?.url,
        }).toEqual({
            onErrorCalls: 1,
            observedOutcome: 'unknown',
            observedUrl: 'http://bank.local/api/in-flight-abort',
        });
    });

    it('allows errorMapper to refine 409 DUPLICATE_REQUEST from outcome rejected to succeeded while enforcing retryable false', async () => {
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 409,
                    ok: false,
                    headers: new Headers(),
                    data: { code: 'DUPLICATE_REQUEST', message: 'Already processed' },
                }),
            },
            errorMapper: (err) => {
                const body = err.details as { code?: string } | undefined;
                return err.status === 409 && body?.code === 'DUPLICATE_REQUEST'
                    ? err.with({ reason: body.code, outcome: 'succeeded', retryable: true })
                    : err;
            },
        });

        const error = await client
            .post('/transfers', { amount: 100 }, { headers: { 'Idempotency-Key': 'tx-dup-1' } })
            .catch((err: unknown) => err);

        expect(error).toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 409,
            reason: 'DUPLICATE_REQUEST',
            outcome: 'succeeded',
            retryable: false,
        });
    });

    it('accepts errorMapper and onError arrays directly, executing mappers left-to-right with isolation and observers concurrently', async () => {
        const mapperCrash = new Error('middle mapper failed');
        const observed: Array<{ handler: string; reason?: string; mapperError?: unknown }> = [];
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 422,
                    ok: false,
                    headers: new Headers(),
                    data: { code: 'DAILY_LIMIT_EXCEEDED', message: 'Limit reached' },
                }),
            },
            errorMapper: [
                (err) => {
                    const body = err.details as { code?: string } | undefined;
                    return body?.code ? err.with({ reason: body.code }) : err;
                },
                () => {
                    throw mapperCrash;
                },
                (err) => err.with({ message: `Friendly: ${err.reason}` }),
            ],
            onError: [
                () => {
                    throw new Error('broken first observer');
                },
                (err, ctx) => {
                    observed.push({ handler: 'second', reason: err.reason, mapperError: ctx?.mapperError });
                },
                (err, ctx) => {
                    observed.push({ handler: 'third', reason: err.reason, mapperError: ctx?.mapperError });
                },
            ],
        });

        const error = await client.post('/transfers', { amount: 50_000 }).catch((err: unknown) => err);
        await Promise.resolve();

        expect({ error, observed }).toEqual({
            error: expect.objectContaining({
                code: 'HTTP_CLIENT_ERROR',
                status: 422,
                reason: 'DAILY_LIMIT_EXCEEDED',
                message: 'Friendly: DAILY_LIMIT_EXCEEDED',
            }),
            observed: [
                { handler: 'second', reason: 'DAILY_LIMIT_EXCEEDED', mapperError: mapperCrash },
                { handler: 'third', reason: 'DAILY_LIMIT_EXCEEDED', mapperError: mapperCrash },
            ],
        });
    });

    it('integrates safe() with problemDetailsMapper and typed reasons end-to-end', async () => {
        type TransferReason = 'INSUFFICIENT_FUNDS' | 'ACCOUNT_BLOCKED';
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 422,
                    ok: false,
                    headers: new Headers({ 'content-type': 'application/problem+json' }),
                    data: {
                        type: 'https://api.bank.local/problems/insufficient-funds',
                        status: 422,
                        code: 'INSUFFICIENT_FUNDS',
                        detail: 'Saldo insuficiente',
                    },
                }),
            },
            errorMapper: [problemDetailsMapper],
        });

        const result = await safe<unknown, TransferReason>(client.post('/transfers', { amount: 99_999 }));

        expect({
            ok: result.ok,
            code: result.error?.code,
            status: result.error?.status,
            outcome: result.error?.outcome,
            reason: result.error?.reason,
            message: result.error?.message,
        }).toEqual({
            ok: false,
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            reason: 'INSUFFICIENT_FUNDS',
            message: 'Saldo insuficiente',
        });
    });
});
