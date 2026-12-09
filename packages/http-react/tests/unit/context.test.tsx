import { render, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpPlatformProvider,
    createPlatformClient,
    useApiClient,
    usePlatformClient,
    type HttpTransport,
    type NormalizedRequest,
    type PlatformClient,
    type RawResponse,
} from '../../src/index';

const okTransport = (data: unknown = { ok: true }): HttpTransport => ({
    send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers(),
        data,
    }),
});

describe('HttpPlatformProvider, usePlatformClient & useApiClient', () => {
    it('throws a clear error when usePlatformClient or useApiClient is called outside HttpPlatformProvider', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            expect(() => renderHook(() => usePlatformClient())).toThrow('HttpPlatformProvider');
            expect(() => renderHook(() => useApiClient())).toThrow('HttpPlatformProvider');
        } finally {
            consoleError.mockRestore();
        }
    });

    it('creates an isolated PlatformClient from config and keeps the same instance across re-renders', () => {
        const transport = okTransport();
        const observed: PlatformClient[] = [];

        function Probe({ tick }: { tick: number }) {
            const client = usePlatformClient();
            const api = useApiClient();
            observed.push(client);
            expect(api).toBe(client.http);
            return <span>{tick}</span>;
        }

        const { rerender } = render(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <Probe tick={1} />
            </HttpPlatformProvider>,
        );

        rerender(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <Probe tick={2} />
            </HttpPlatformProvider>,
        );

        expect(observed).toHaveLength(2);
        expect(observed[1]).toBe(observed[0]);
    });

    it('clears the owned PlatformClient cache automatically when the provider unmounts', async () => {
        const transport = okTransport(['acc-1']);
        let capturedClient: PlatformClient | undefined;

        function Capture() {
            capturedClient = usePlatformClient();
            return null;
        }

        const { unmount } = render(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <Capture />
            </HttpPlatformProvider>,
        );

        const resource = capturedClient!.resource<string[]>('/accounts');
        await resource.fetch();
        expect(resource.getSnapshot().status).toBe('success');

        unmount();
        expect(resource.getSnapshot().status).toBe('idle');
    });

    it('uses a pre-constructed PlatformClient without clearing it when the provider unmounts', async () => {
        const externalClient = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport(['acc-1']),
        });
        const resource = externalClient.resource<string[]>('/accounts');
        await resource.fetch();

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider client={externalClient}>{children}</HttpPlatformProvider>
        );
        const { result, unmount } = renderHook(() => usePlatformClient(), { wrapper });

        expect(result.current).toBe(externalClient);
        unmount();

        expect(resource.getSnapshot().status).toBe('success');
        expect(resource.getSnapshot().data).toEqual(['acc-1']);
    });

    it('isolates sibling HttpPlatformProvider trees without leaking state', () => {
        const clients: PlatformClient[] = [];

        function Collector() {
            clients.push(usePlatformClient());
            return null;
        }

        render(
            <>
                <HttpPlatformProvider config={{ baseUrl: 'http://bff-a.local' }}>
                    <Collector />
                </HttpPlatformProvider>
                <HttpPlatformProvider config={{ baseUrl: 'http://bff-b.local' }}>
                    <Collector />
                </HttpPlatformProvider>
            </>,
        );

        expect(clients).toHaveLength(2);
        expect(clients[0]).not.toBe(clients[1]);
    });
});
