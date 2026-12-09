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
    it('serializes JSON object bodies and sets Content-Type automatically', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JSON.stringify({ id: 'mov-1' }), {
                status: 201,
                headers: { 'content-type': 'application/json' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest({ method: 'POST', body: { amount: 250 } }));

        expect(raw.status).toBe(201);
        expect(raw.data).toEqual({ id: 'mov-1' });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://bank.local/api/accounts',
            expect.objectContaining({
                method: 'POST',
                body: '{"amount":250}',
                headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
            }),
        );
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

        const init = fetchMock.mock.calls[0]?.[1];
        expect(init?.headers).toEqual({ 'content-type': 'application/merge-patch+json' });
    });

    it('passes FormData bodies directly without JSON serialization', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);
        const formData = new FormData();
        formData.append('receipt', 'file-content');

        await transport.send(createRequest({ method: 'POST', body: formData }));

        const init = fetchMock.mock.calls[0]?.[1];
        expect(init?.body).toBe(formData);
    });

    it('returns null data for 204 No Content and empty response bodies', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
        const transport = new FetchTransport(fetchMock);

        const raw = await transport.send(createRequest({ method: 'DELETE' }));

        expect(raw.status).toBe(204);
        expect(raw.data).toBeNull();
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

        expect(raw.ok).toBe(false);
        expect(raw.data).toEqual({ detail: 'Account frozen' });
    });

    it('throws PARSE_ERROR when a JSON response body is malformed', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
            new Response('{invalid', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
        );
        const transport = new FetchTransport(fetchMock);

        await expect(transport.send(createRequest())).rejects.toMatchObject({
            code: 'PARSE_ERROR',
            status: 200,
            retryable: false,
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

    it('throws ABORTED_ERROR before dispatching fetch when signal is already aborted', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);
        const controller = new AbortController();
        controller.abort();

        await expect(transport.send(createRequest({ signal: controller.signal }))).rejects.toMatchObject({
            code: 'ABORTED_ERROR',
            retryable: false,
        });

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws ABORTED_ERROR when external signal aborts an in-flight request', async () => {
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
            retryable: false,
        });
    });

    it('throws retryable TIMEOUT_ERROR when timeoutMs elapses before response', async () => {
        const fetchMock = vi.fn<typeof fetch>(
            (_url, init) =>
                new Promise<Response>((_, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('Timed out', 'AbortError'));
                    });
                }),
        );
        const transport = new FetchTransport(fetchMock);

        await expect(transport.send(createRequest({ timeoutMs: 15 }))).rejects.toMatchObject({
            code: 'TIMEOUT_ERROR',
            retryable: true,
        });
    });

    it('throws non-retryable UNKNOWN_ERROR without calling fetch when request body cannot be serialized', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);
        const circular: Record<string, unknown> = {};
        circular.self = circular;

        await expect(transport.send(createRequest({ method: 'POST', body: circular }))).rejects.toMatchObject({
            code: 'UNKNOWN_ERROR',
            retryable: false,
        });

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws non-retryable UNKNOWN_ERROR without calling fetch when JSON.stringify returns undefined', async () => {
        const fetchMock = vi.fn<typeof fetch>();
        const transport = new FetchTransport(fetchMock);

        await expect(transport.send(createRequest({ method: 'POST', body: Symbol('non-json') }))).rejects.toMatchObject(
            {
                code: 'UNKNOWN_ERROR',
                retryable: false,
            },
        );

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws retryable NETWORK_ERROR when fetch rejects with a network failure', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
        const transport = new FetchTransport(fetchMock);

        await expect(transport.send(createRequest())).rejects.toMatchObject({
            code: 'NETWORK_ERROR',
            retryable: true,
        });
    });

    it('invokes fetch without binding FetchTransport as `this` (prevents browser Illegal invocation)', async () => {
        const transport = new FetchTransport(strictBrowserFetch as typeof fetch);
        const result = await transport.send(createRequest());

        expect(result.ok).toBe(true);
        expect(result.data).toEqual({ ok: true });
    });
});
