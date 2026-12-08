import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    buildRequestUrl,
    createApiClient,
    mergeHeaders,
    normalizeRoutePath,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../../src/index.js';

describe('normalizeRoutePath', () => {
    it('adds a leading slash and removes trailing slashes from relative paths', () => {
        expect(normalizeRoutePath('accounts')).toBe('/accounts');
        expect(normalizeRoutePath('/accounts/')).toBe('/accounts');
        expect(normalizeRoutePath('/')).toBe('/');
    });

    it('strips query parameters when deriving a canonical route key', () => {
        expect(normalizeRoutePath('/accounts/123?delay=200&fail=500')).toBe('/accounts/123');
    });

    it('extracts normalized pathname from absolute HTTP URLs', () => {
        expect(normalizeRoutePath('https://api.bank.test/v1/accounts/')).toBe('/v1/accounts');
    });
});

describe('buildRequestUrl', () => {
    it('joins baseUrl and relative path without duplicate slashes', () => {
        expect(buildRequestUrl('http://localhost:3001/api/', '/accounts')).toBe('http://localhost:3001/api/accounts');
    });

    it('appends defined query parameters while omitting null and undefined values', () => {
        expect(
            buildRequestUrl('http://localhost:3001/api', '/movements', {
                accountId: 'acc-1',
                limit: 10,
                includePending: true,
                omitted: undefined,
                alsoOmitted: null,
            }),
        ).toBe('http://localhost:3001/api/movements?accountId=acc-1&limit=10&includePending=true');
    });

    it('uses & separator when path already contains query parameters', () => {
        expect(buildRequestUrl('http://localhost:3001/api', '/accounts?active=1', { page: 2 })).toBe(
            'http://localhost:3001/api/accounts?active=1&page=2',
        );
    });

    it('overrides duplicate query parameter keys already present in path', () => {
        expect(buildRequestUrl('http://localhost:3001/api', '/accounts?page=1&active=1', { page: 3 })).toBe(
            'http://localhost:3001/api/accounts?page=3&active=1',
        );
    });

    it('preserves absolute path URLs without prepending baseUrl', () => {
        expect(buildRequestUrl('http://localhost:3001/api', 'https://other.test/health')).toBe(
            'https://other.test/health',
        );
    });
});

const okTransport = (data: unknown = { ok: true }): HttpTransport => ({
    send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers(),
        data,
    }),
});

describe('mergeHeaders', () => {
    it('overrides earlier headers case-insensitively without keeping duplicate keys', () => {
        const merged = mergeHeaders(
            { Accept: 'application/json', Authorization: 'Bearer old' },
            { authorization: 'Bearer new', 'x-channel': 'mobile' },
        );

        expect(merged).toEqual({
            Accept: 'application/json',
            authorization: 'Bearer new',
            'x-channel': 'mobile',
        });
    });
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

    it('applies custom errorMapper and notifies global onError hook on failure', async () => {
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

        await expect(client.get('/accounts')).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            message: 'Servicio temporalmente no disponible',
        });

        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0]?.[0]?.message).toBe('Servicio temporalmente no disponible');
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

        await expect(client.get('/accounts')).rejects.toMatchObject({
            code: 'ABORTED_ERROR',
        });
        expect(onError).not.toHaveBeenCalled();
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

        await expect(client.get('/accounts')).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            message: 'Original failure',
        });
        expect(onError).toHaveBeenCalledTimes(1);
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

        await expect(client.get('/accounts')).rejects.toMatchObject({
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

        await expect(client.get('/accounts')).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
            message: 'Upstream unavailable',
        });
    });

    it('normalizes correlationIdFactory failures and guarantees loading state is never left active', async () => {
        const onError = vi.fn<(error: HttpError) => void>();
        const client = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(),
            correlationIdFactory: () => {
                throw new Error('crypto unavailable');
            },
            onError,
        });

        await expect(client.get('/accounts')).rejects.toMatchObject({
            code: 'UNKNOWN_ERROR',
            message: 'crypto unavailable',
        });
        expect(client.loading.getSnapshot().isLoading).toBe(false);
        expect(client.loading.getSnapshot().pendingCount).toBe(0);
        expect(onError).toHaveBeenCalledTimes(1);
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

        expect(res.data).toEqual({ ok: true });
        expect(calls).toBe(2);
        expect(shouldRetry).toHaveBeenCalledTimes(1);
        expect(shouldRetry.mock.calls[0]?.[0]).toMatchObject({
            code: 'UNKNOWN_ERROR',
            message: 'custom transport glitch',
        });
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

        await expect(client.get('/accounts', { retry: false })).rejects.toMatchObject({
            status: 503,
        });
        expect(send).toHaveBeenCalledTimes(1);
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
});
