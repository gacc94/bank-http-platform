import { describe, expect, it, vi } from 'vitest';

import { FetchTransport, type NormalizedRequest } from '../../../src/index';

const createRequest = (overrides: Partial<NormalizedRequest> = {}): NormalizedRequest => ({
    method: 'GET',
    url: 'http://bank.local/api/accounts',
    headers: { Accept: 'application/json' },
    timeoutMs: 1_000,
    correlationId: 'corr-1',
    ...overrides,
});

function strictBrowserFetch(this: unknown): Promise<Response> {
    if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        }),
    );
}

describe('FetchTransport', () => {
    it('serializes JSON object bodies, sets Content-Type, and parses the JSON response', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JSON.stringify({ id: 'mov-1' }), {
                status: 201,
                headers: { 'content-type': 'application/json' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest({ method: 'POST', body: { amount: 250 } }));

        expect({
            status: raw.status,
            data: raw.data,
            fetchCall: fetchMock.mock.calls[0],
        }).toEqual({
            status: 201,
            data: { id: 'mov-1' },
            fetchCall: [
                'http://bank.local/api/accounts',
                expect.objectContaining({
                    method: 'POST',
                    body: '{"amount":250}',
                    headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
                }),
            ],
        });
    });

    it('preserves caller-provided Content-Type header case-insensitively', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);

        await transport.send(
            createRequest({
                method: 'POST',
                headers: { 'content-type': 'application/merge-patch+json' },
                body: { alias: 'Cuenta' },
            }),
        );

        expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ 'content-type': 'application/merge-patch+json' });
    });

    it.each<[string, () => BodyInit]>([
        ['FormData', () => new FormData()],
        ['Blob', () => new Blob(['binary-receipt'], { type: 'application/pdf' })],
        ['URLSearchParams', () => new URLSearchParams({ accountId: 'acc-1', type: 'DEBIT' })],
        ['ArrayBuffer', () => new ArrayBuffer(8)],
        ['Uint8Array (ArrayBufferView)', () => new Uint8Array([1, 2, 3])],
    ])(
        'passes raw %s body directly without JSON serialization or overriding Content-Type',
        async (_label, makeBody) => {
            const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
            const transport = new FetchTransport(fetchMock);
            const body = makeBody();

            await transport.send(createRequest({ method: 'POST', body }));

            expect({
                sentBody: fetchMock.mock.calls[0]?.[1]?.body,
                headers: fetchMock.mock.calls[0]?.[1]?.headers,
            }).toEqual({
                sentBody: body,
                headers: { Accept: 'application/json' },
            });
        },
    );

    it('passes ReadableStream bodies with duplex: half required by Fetch runtimes', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);
        const stream = new ReadableStream();

        await transport.send(createRequest({ method: 'POST', body: stream }));

        expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
            body: stream,
            duplex: 'half',
            headers: { Accept: 'application/json' },
        });
    });

    it('returns null data for 204 No Content and empty response bodies', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest({ method: 'DELETE' }));

        expect({ status: raw.status, data: raw.data }).toEqual({ status: 204, data: null });
    });

    it('treats body: null as absent instead of serializing the literal string "null"', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);

        await transport.send(createRequest({ method: 'POST', body: null }));

        expect({
            body: fetchMock.mock.calls[0]?.[1]?.body,
            headers: fetchMock.mock.calls[0]?.[1]?.headers,
        }).toEqual({
            body: undefined,
            headers: { Accept: 'application/json' },
        });
    });

    it('returns plain text as string when response Content-Type is not JSON', async () => {
        const fetchMock = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } }));
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest());

        expect(raw.data).toBe('OK');
    });

    it('parses application/problem+json RFC 7807 error payloads as JSON', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JSON.stringify({ detail: 'Account frozen' }), {
                status: 422,
                headers: { 'content-type': 'application/problem+json' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest());

        expect({ ok: raw.ok, status: raw.status, data: raw.data }).toEqual({
            ok: false,
            status: 422,
            data: { detail: 'Account frozen' },
        });
    });

    it('throws PARSE_ERROR with outcome succeeded and serverRequestId when an OK JSON response body is malformed', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response('{invalid', {
                status: 201,
                headers: { 'content-type': 'application/json', 'x-request-id': 'srv-201' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest({ method: 'POST', body: { amount: 100 } }));

        await expect(promise).rejects.toMatchObject({
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-201',
            retryable: false,
        });
    });

    it('throws non-retryable NETWORK_ERROR with outcome succeeded when reading the body of a 201 response drops', async () => {
        const fakeResponse = {
            status: 201,
            ok: true,
            headers: new Headers({ 'content-type': 'application/json', 'x-request-id': 'srv-drop-201' }),
            text: vi.fn<() => Promise<string>>().mockRejectedValue(new TypeError('stream interrupted')),
        } as unknown as Response;
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(fakeResponse);
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest({ method: 'POST', body: { amount: 250 } }));

        await expect(promise).rejects.toMatchObject({
            code: 'NETWORK_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-drop-201',
            message: 'Response body could not be read',
            retryable: false,
        });
    });

    it('throws non-retryable TIMEOUT_ERROR with outcome succeeded when timeoutMs elapses while reading a 201 body', async () => {
        const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
            return {
                status: 201,
                ok: true,
                headers: new Headers({ 'content-type': 'application/json', 'x-request-id': 'srv-slow-body' }),
                text: () =>
                    new Promise<string>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => {
                            reject(new DOMException('Body timed out', 'AbortError'));
                        });
                    }),
            } as unknown as Response;
        });
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest({ method: 'POST', body: { amount: 250 }, timeoutMs: 15 }));

        await expect(promise).rejects.toMatchObject({
            code: 'TIMEOUT_ERROR',
            status: 201,
            outcome: 'succeeded',
            serverRequestId: 'srv-slow-body',
            message: 'Response body could not be read',
            retryable: false,
        });
    });

    it('preserves raw text instead of throwing PARSE_ERROR when a non-OK response has invalid JSON body', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response('<html>502 Bad Gateway</html>', {
                status: 502,
                headers: { 'content-type': 'application/json' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest());

        expect({ ok: raw.ok, status: raw.status, data: raw.data }).toEqual({
            ok: false,
            status: 502,
            data: '<html>502 Bad Gateway</html>',
        });
    });

    it('forwards Fetch credentials mode when configured for HttpOnly cookie sessions', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);

        await transport.send(createRequest({ credentials: 'include' }));

        expect(fetchMock).toHaveBeenCalledWith(
            'http://bank.local/api/accounts',
            expect.objectContaining({ credentials: 'include' }),
        );
    });

    it('throws ABORTED_ERROR with outcome not_sent before dispatching fetch when signal is already aborted', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);
        const controller = new AbortController();
        controller.abort();

        const error = await transport.send(createRequest({ signal: controller.signal })).catch((err: unknown) => err);

        expect({ error, fetchCalls: fetchMock.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'ABORTED_ERROR', outcome: 'not_sent', retryable: false }),
            fetchCalls: 0,
        });
    });

    it('throws ABORTED_ERROR with outcome unknown when external signal aborts an in-flight request', async () => {
        const controller = new AbortController();
        const fetchMock = vi.fn<typeof fetch>(
            (_url, init) =>
                new Promise<Response>((_, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('Aborted', 'AbortError'));
                    });
                }),
        );
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest({ signal: controller.signal }));
        controller.abort();

        await expect(promise).rejects.toMatchObject({
            code: 'ABORTED_ERROR',
            outcome: 'unknown',
            retryable: false,
        });
    });

    it('throws retryable TIMEOUT_ERROR with outcome unknown when timeoutMs elapses before response', async () => {
        const fetchMock = vi.fn<typeof fetch>(
            (_url, init) =>
                new Promise<Response>((_, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('Timed out', 'AbortError'));
                    });
                }),
        );
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest({ timeoutMs: 15 }));

        await expect(promise).rejects.toMatchObject({
            code: 'TIMEOUT_ERROR',
            outcome: 'unknown',
            retryable: true,
        });
    });

    it('throws non-retryable REQUEST_ERROR with outcome not_sent without calling fetch when request body cannot be serialized', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);
        const circular: Record<string, unknown> = {};
        circular.self = circular;

        const error = await transport
            .send(createRequest({ method: 'POST', body: circular }))
            .catch((err: unknown) => err);

        expect({ error, fetchCalls: fetchMock.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'REQUEST_ERROR', outcome: 'not_sent', retryable: false }),
            fetchCalls: 0,
        });
    });

    it('throws non-retryable REQUEST_ERROR with outcome not_sent without calling fetch when JSON.stringify returns undefined', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);

        const error = await transport
            .send(createRequest({ method: 'POST', body: Symbol('non-json') }))
            .catch((err: unknown) => err);

        expect({ error, fetchCalls: fetchMock.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'REQUEST_ERROR', outcome: 'not_sent', retryable: false }),
            fetchCalls: 0,
        });
    });

    it('rejects malformed headers (such as CRLF injection) as non-retryable REQUEST_ERROR with outcome not_sent without calling fetch', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);

        const error = await transport
            .send(createRequest({ headers: { 'X-Custom': 'ok\r\nX-Injected: evil' } }))
            .catch((err: unknown) => err);

        expect({ error, fetchCalls: fetchMock.mock.calls.length }).toEqual({
            error: expect.objectContaining({ code: 'REQUEST_ERROR', outcome: 'not_sent', retryable: false }),
            fetchCalls: 0,
        });
    });

    it('throws retryable NETWORK_ERROR with outcome unknown when fetch rejects with a network failure', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
        const transport = new FetchTransport(fetchMock);

        const promise = transport.send(createRequest());

        await expect(promise).rejects.toMatchObject({
            code: 'NETWORK_ERROR',
            outcome: 'unknown',
            retryable: true,
        });
    });

    it('invokes fetch without binding FetchTransport as `this` (prevents browser Illegal invocation)', async () => {
        const transport = new FetchTransport(strictBrowserFetch as typeof fetch);

        const result = await transport.send(createRequest());

        expect({ ok: result.ok, data: result.data }).toEqual({ ok: true, data: { ok: true } });
    });

    it.each([Number.POSITIVE_INFINITY, 0, 3_000_000_000])(
        'disables the per-attempt timer safely without immediate timeout when timeoutMs is %s',
        async (timeoutMs) => {
            const fetchMock = vi.fn<typeof fetch>(async () => {
                await new Promise((resolve) => setTimeout(resolve, 15));
                return new Response(JSON.stringify({ ok: true }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            });
            const transport = new FetchTransport(fetchMock);

            const result = await transport.send(createRequest({ timeoutMs }));

            expect({ ok: result.ok, data: result.data }).toEqual({ ok: true, data: { ok: true } });
        },
    );
});
