import { HttpResponse as MswResponse, delay, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApiClient, isHttpError } from '../../src/index';

const BASE_URL = 'http://bank.local/api';

let flakyGetAttempts = 0;
let flakyPostAttempts = 0;
let badGatewayHtmlAttempts = 0;
let retryablePostKeys: Array<string | null> = [];

const server = setupServer(
    http.post(`${BASE_URL}/movements`, () =>
        MswResponse.json(
            { detail: 'Movement amount must be non-zero', field: 'amount' },
            { status: 400, headers: { 'content-type': 'application/problem+json' } },
        ),
    ),

    http.get(`${BASE_URL}/server-error`, () => MswResponse.json({ message: 'Core banking timeout' }, { status: 500 })),

    http.get(
        `${BASE_URL}/malformed`,
        () =>
            new MswResponse('{not-valid-json', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    ),

    http.get(`${BASE_URL}/slow`, async () => {
        await delay(200);
        return MswResponse.json({ slow: true });
    }),

    http.get(`${BASE_URL}/network-fail`, () => MswResponse.error()),

    http.get(`${BASE_URL}/flaky`, () => {
        flakyGetAttempts += 1;
        if (flakyGetAttempts < 3) {
            return MswResponse.json({ message: 'Temporarily unavailable' }, { status: 503 });
        }
        return MswResponse.json({ recovered: true });
    }),

    http.post(`${BASE_URL}/flaky-post`, () => {
        flakyPostAttempts += 1;
        return MswResponse.json({ message: 'Service unavailable' }, { status: 503 });
    }),

    http.get(`${BASE_URL}/gateway-html-502`, () => {
        badGatewayHtmlAttempts += 1;
        if (badGatewayHtmlAttempts === 1) {
            return new MswResponse('<html>502 Bad Gateway</html>', {
                status: 502,
                headers: { 'content-type': 'application/json' },
            });
        }
        return MswResponse.json({ recoveredFromGatewayHtml: true });
    }),

    http.post(
        `${BASE_URL}/created-malformed`,
        () =>
            new MswResponse('{truncated-json', {
                status: 201,
                headers: { 'content-type': 'application/json', 'x-request-id': 'srv-tx-201' },
            }),
    ),

    http.post(`${BASE_URL}/insufficient-funds`, () =>
        MswResponse.json(
            { code: 'INSUFFICIENT_FUNDS', detail: 'Saldo insuficiente' },
            { status: 422, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'srv-422-1' } },
        ),
    ),

    http.post(`${BASE_URL}/idempotent-post`, ({ request }) => {
        retryablePostKeys.push(request.headers.get('idempotency-key'));
        if (retryablePostKeys.length === 1) {
            return MswResponse.json({ message: 'Temporarily unavailable' }, { status: 503 });
        }
        return MswResponse.json({ id: 'mov-safe-1' }, { status: 201 });
    }),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
    server.resetHandlers();
    flakyGetAttempts = 0;
    flakyPostAttempts = 0;
    badGatewayHtmlAttempts = 0;
    retryablePostKeys = [];
});
afterAll(() => server.close());

describe('ApiClient error normalization & resilience integration (MSW)', () => {
    it('normalizes 400 RFC 7807 Problem Details into HTTP_CLIENT_ERROR with details', async () => {
        const onError = vi.fn<(error: unknown) => void>();
        const client = createApiClient({ baseUrl: BASE_URL, onError });

        await expect(client.post('/movements', { amount: 0 })).rejects.toSatisfy((error: unknown) => {
            expect(isHttpError(error)).toBe(true);
            if (!isHttpError(error)) return false;
            expect(error.code).toBe('HTTP_CLIENT_ERROR');
            expect(error.status).toBe(400);
            expect(error.message).toBe('Movement amount must be non-zero');
            expect(error.details).toEqual({
                detail: 'Movement amount must be non-zero',
                field: 'amount',
            });
            return true;
        });
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('normalizes 500 responses into non-retryable HTTP_SERVER_ERROR masking internal server messages by default', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        await expect(client.get('/server-error')).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            message: 'HTTP request failed with status 500',
            details: { message: 'Core banking timeout' },
            retryable: false,
        });
    });

    it('normalizes invalid JSON bodies into PARSE_ERROR', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        await expect(client.get('/malformed')).rejects.toMatchObject({
            code: 'PARSE_ERROR',
            retryable: false,
        });
    });

    it('normalizes slow responses exceeding timeoutMs into retryable TIMEOUT_ERROR', async () => {
        const client = createApiClient({ baseUrl: BASE_URL, timeoutMs: 40 });

        await expect(client.get('/slow')).rejects.toMatchObject({
            code: 'TIMEOUT_ERROR',
            retryable: true,
        });
    });

    it('normalizes caller AbortController cancellation into non-retryable ABORTED_ERROR', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });
        const controller = new AbortController();
        controller.abort();

        await expect(client.get('/slow', { signal: controller.signal })).rejects.toMatchObject({
            code: 'ABORTED_ERROR',
            retryable: false,
        });
    });

    it('normalizes transport failures into retryable NETWORK_ERROR', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        await expect(client.get('/network-fail')).rejects.toMatchObject({
            code: 'NETWORK_ERROR',
            retryable: true,
        });
    });

    it('retries transient HTTP 503 responses on idempotent GET requests', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            retry: { maxAttempts: 2, baseDelayMs: 5 },
        });

        const res = await client.get<{ recovered: boolean }>('/flaky');

        expect(res.data.recovered).toBe(true);
        expect(flakyGetAttempts).toBe(3);
    });

    it('never retries HTTP 503 responses on POST requests by default', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            retry: { maxAttempts: 2, baseDelayMs: 5 },
        });

        await expect(client.post('/flaky-post', { amount: 100 })).rejects.toMatchObject({
            code: 'HTTP_SERVER_ERROR',
            status: 503,
        });
        expect(flakyPostAttempts).toBe(1);
    });

    it('retries a 502 gateway response with invalid JSON HTML body instead of failing with PARSE_ERROR', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            retry: { maxAttempts: 1, baseDelayMs: 0 },
        });

        const res = await client.get<{ recoveredFromGatewayHtml: boolean }>('/gateway-html-502');

        expect(res.data.recoveredFromGatewayHtml).toBe(true);
        expect(badGatewayHtmlAttempts).toBe(2);
    });

    it('reuses one stable Idempotency-Key across retries when retryOnNonIdempotent is enabled on POST', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            retry: { maxAttempts: 1, baseDelayMs: 0, retryOnNonIdempotent: true },
        });

        const res = await client.post<{ id: string }>('/idempotent-post', { amount: 250 });

        expect(res.data.id).toBe('mov-safe-1');
        expect(retryablePostKeys).toHaveLength(2);
        expect(retryablePostKeys[0]).toBeTruthy();
        expect(retryablePostKeys[0]).toBe(retryablePostKeys[1]);
    });

    it('marks malformed JSON on a 201 POST response as PARSE_ERROR with outcome succeeded and serverRequestId', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        await expect(client.post('/created-malformed', { amount: 500 })).rejects.toMatchObject({
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-tx-201',
            retryable: false,
        });
    });

    it('populates domain reason via errorMapper on 422 responses while preserving outcome rejected and serverRequestId', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            errorMapper: (error) => {
                const body = error.details as { code?: string } | undefined;
                return error.status === 422 && body?.code ? error.with({ reason: body.code }) : error;
            },
        });

        await expect(client.post('/insufficient-funds', { amount: 99_999 })).rejects.toMatchObject({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            outcome: 'rejected',
            reason: 'INSUFFICIENT_FUNDS',
            serverRequestId: 'srv-422-1',
            retryable: false,
        });
    });
});
