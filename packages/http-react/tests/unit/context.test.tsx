import { render, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpPlatformProvider,
    createPlatformClient,
    useApiClient,
    usePlatformClient,
    type ApiClient,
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
    it.each<[string, () => unknown]>([
        ['usePlatformClient', () => usePlatformClient()],
        ['useApiClient', () => useApiClient()],
    ])('throws a clear error when %s is called outside HttpPlatformProvider', (_hookName, hook) => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

        const act = () => renderHook(hook);

        try {
            expect(act).toThrow('HttpPlatformProvider');
        } finally {
            consoleError.mockRestore();
        }
    });

    it('creates an isolated PlatformClient from config, exposes its ApiClient, and keeps the same instance across re-renders', () => {
        const transport = okTransport();
        const observed: Array<{ client: PlatformClient; api: ApiClient }> = [];

        function Probe({ tick }: { tick: number }) {
            const client = usePlatformClient();
            const api = useApiClient();
            observed.push({ client, api });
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

        expect({
            renders: observed.length,
            sameClientAcrossRenders: observed[1]?.client === observed[0]?.client,
            apiMatchesClientHttp: observed.every((entry) => entry.api === entry.client.http),
        }).toEqual({
            renders: 2,
            sameClientAcrossRenders: true,
            apiMatchesClientHttp: true,
        });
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
        const statusBeforeUnmount = resource.getSnapshot().status;

        unmount();

        expect({ statusBeforeUnmount, statusAfterUnmount: resource.getSnapshot().status }).toEqual({
            statusBeforeUnmount: 'success',
            statusAfterUnmount: 'idle',
        });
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
        const providedClient = result.current;
        unmount();

        expect({
            sameInstance: providedClient === externalClient,
            statusAfterUnmount: resource.getSnapshot().status,
            dataAfterUnmount: resource.getSnapshot().data,
        }).toEqual({
            sameInstance: true,
            statusAfterUnmount: 'success',
            dataAfterUnmount: ['acc-1'],
        });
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

        expect({
            providerCount: clients.length,
            distinctInstances: clients[0] !== clients[1],
        }).toEqual({
            providerCount: 2,
            distinctInstances: true,
        });
    });
});
