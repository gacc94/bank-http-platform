import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    bindAbortSignalToClient,
    createApiClient,
    isHttpResponse,
    unwrapResponseData,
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
                    status: 500,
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
                code: 'HTTP_SERVER_ERROR',
                status: 500,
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
            message: 'Upstream unavailable',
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
            message: 'Upstream unavailable',
        });
    });

    it('normalizes correlationIdFactory failures, notifies onError, and never leaves loading active', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(),
            correlationIdFactory: () => {
                throw new Error('crypto unavailable');
            },
            onError,
        });

        const error = await client.get('/accounts').catch((err: unknown) => err);

        expect({
            error,
            loading: client.loading.getSnapshot(),
            onErrorCalls: onError.mock.calls.length,
        }).toEqual({
            error: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                message: 'crypto unavailable',
            }),
            loading: { isLoading: false, pendingCount: 0, byKey: {} },
            onErrorCalls: 1,
        });
    });

    it('normalizes raw errors from custom HttpTransport before invoking retry.shouldRetry', async () => {
        let calls = 0;
        const shouldRetry = vi.fn<(error: HttpError, attempt: number) => boolean>(() => true);
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            retry: { maxAttempts: 1, baseDelayMs: 0, shouldRetry },
            transport: {
                send: async () => {
                    calls += 1;
                    if (calls === 1) {
                        throw new TypeError('custom transport glitch');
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
        }).toEqual({
            data: { ok: true },
            calls: 2,
            shouldRetryCalls: 1,
            firstRetriedError: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                message: 'custom transport glitch',
            }),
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

    it('enforces total deadlineMs across retry backoff sleeps and fails with non-retryable TIMEOUT_ERROR', async () => {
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
                code: 'TIMEOUT_ERROR',
                retryable: false,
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

    it('normalizes throwing options.parse into non-retryable PARSE_ERROR preserving status, correlationId, and onError', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'corr-parse-api',
            transport: okTransport({ unexpected: true }),
            onError,
        });

        const error = await client
            .get('/accounts', {
                parse: () => {
                    throw new Error('Schema validation failed');
                },
            })
            .catch((err: unknown) => err);

        expect({ error, onErrorCalls: onError.mock.calls.length }).toEqual({
            error: expect.objectContaining({
                code: 'PARSE_ERROR',
                status: 200,
                correlationId: 'corr-parse-api',
                message: 'Schema validation failed',
                retryable: false,
            }),
            onErrorCalls: 1,
        });
    });

    it('rejects untrusted cross-origin absolute URLs before dispatching transport to prevent header leakage', async () => {
        const transport = okTransport();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            headers: { Authorization: 'Bearer secret-token' },
            transport,
        });

        const error = await client.get('https://evil.example/steal').catch((err: unknown) => err);

        expect({ error, sendCalls: (transport.send as ReturnType<typeof vi.fn>).mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'UNKNOWN_ERROR' }),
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
            code: 'UNKNOWN_ERROR',
            retryable: false,
            message: expect.stringContaining('Web Crypto API'),
        });
    });
});
