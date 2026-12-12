import { render, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpPlatformProvider,
    createPlatformClient,
    problemDetailsMapper,
    safe,
    useApiClient,
    usePlatformClient,
    type ApiClient,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpPlatformInterceptor,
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

const insufficientFundsMapper: HttpErrorMapper = (error) =>
    error.reason === 'INSUFFICIENT_FUNDS'
        ? error.with({ message: 'Fondos insuficientes para completar la transferencia.' })
        : error;

const brokenHandler: HttpErrorHandler = () => {
    throw new Error('broken observer');
};

const channelInterceptor: HttpPlatformInterceptor = (req, next) =>
    next({ ...req, headers: { ...req.headers, 'X-Channel': 'react-web' } });

const traceInterceptor: HttpPlatformInterceptor = (req, next) =>
    next({ ...req, headers: { ...req.headers, 'X-App': 'movements' } });

const unavailableMapper: HttpErrorMapper = (error) =>
    error.status === 503 ? error.with({ message: 'Servicio en mantenimiento.' }) : error;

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

    it('runs multiple interceptors, isolated errorMappers, and concurrent onError handlers via provider config', async () => {
        const trace: string[] = [];
        const mapperBug = new Error('second mapper exploded');
        const observed: Array<{ reason?: string; message: string; mapperError?: unknown }> = [];
        const transport: HttpTransport = {
            send: async () => ({
                status: 422,
                ok: false,
                headers: new Headers(),
                data: {
                    type: 'https://bank.local/errors/insufficient-funds',
                    title: 'Unprocessable Entity',
                    status: 422,
                    detail: 'Saldo insuficiente en la cuenta.',
                    code: 'INSUFFICIENT_FUNDS',
                },
            }),
        };
        const outerInterceptor: HttpPlatformInterceptor = async (req, next) => {
            trace.push('outer:before');
            try {
                return await next(req);
            } catch (error) {
                trace.push('outer:catch');
                throw error;
            }
        };
        const innerInterceptor: HttpPlatformInterceptor = async (req, next) => {
            trace.push('inner:before');
            try {
                return await next(req);
            } catch (error) {
                trace.push('inner:catch');
                throw error;
            }
        };
        const brokenMapper: HttpErrorMapper = () => {
            throw mapperBug;
        };
        const telemetryHandler: HttpErrorHandler = (error, ctx) => {
            observed.push({ reason: error.reason, message: error.message, mapperError: ctx?.mapperError });
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider
                config={{
                    baseUrl: 'http://bank.local/api',
                    transport,
                    interceptors: [outerInterceptor, innerInterceptor],
                    errorMapper: [problemDetailsMapper, brokenMapper, insufficientFundsMapper],
                    onError: [brokenHandler, telemetryHandler],
                }}
            >
                {children}
            </HttpPlatformProvider>
        );
        const { result } = renderHook(() => useApiClient(), { wrapper });

        const { error } = await safe(result.current.post('/transfers', { amount: 500 }));
        await Promise.resolve();

        expect({
            trace,
            reason: error?.reason,
            outcome: error?.outcome,
            message: error?.message,
            observed,
        }).toEqual({
            trace: ['outer:before', 'inner:before', 'inner:catch', 'outer:catch'],
            reason: 'INSUFFICIENT_FUNDS',
            outcome: 'rejected',
            message: 'Fondos insuficientes para completar la transferencia.',
            observed: [
                {
                    reason: 'INSUFFICIENT_FUNDS',
                    message: 'Fondos insuficientes para completar la transferencia.',
                    mapperError: mapperBug,
                },
            ],
        });
    });

    it('supports multiple interceptors, errorMappers, and onError handlers via pre-constructed createPlatformClient', async () => {
        const sentHeaders: Record<string, string>[] = [];
        const observed: string[] = [];
        const transport: HttpTransport = {
            send: async (req) => {
                sentHeaders.push(req.headers);
                return {
                    status: 503,
                    ok: false,
                    headers: new Headers(),
                    data: { title: 'Service Unavailable', status: 503, code: 'CORE_MAINTENANCE' },
                };
            },
        };
        const firstHandler: HttpErrorHandler = (error) => {
            observed.push(`first:${error.reason}`);
        };
        const secondHandler: HttpErrorHandler = (error) => {
            observed.push(`second:${error.message}`);
        };
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport,
            interceptors: [channelInterceptor, traceInterceptor],
            errorMapper: [problemDetailsMapper, unavailableMapper],
            onError: [firstHandler, secondHandler],
        });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider client={client}>{children}</HttpPlatformProvider>
        );
        const { result } = renderHook(() => useApiClient(), { wrapper });

        const { error } = await safe(result.current.get('/accounts'));
        await Promise.resolve();

        expect({
            channel: sentHeaders[0]?.['X-Channel'],
            app: sentHeaders[0]?.['X-App'],
            reason: error?.reason,
            message: error?.message,
            observed,
        }).toEqual({
            channel: 'react-web',
            app: 'movements',
            reason: 'CORE_MAINTENANCE',
            message: 'Servicio en mantenimiento.',
            observed: ['first:CORE_MAINTENANCE', 'second:Servicio en mantenimiento.'],
        });
    });
});
