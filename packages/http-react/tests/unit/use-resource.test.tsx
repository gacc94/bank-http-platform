import { act, render, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
    HttpError,
    HttpPlatformProvider,
    useMutation,
    useResource,
    type HttpMutationResult,
    type HttpResourceResult,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
    type StandardSchemaV1,
} from '../../src/index';

const waitUntil = (predicate: () => boolean): Promise<void> =>
    waitFor(() => {
        if (!predicate()) {
            throw new Error('Condition not yet met');
        }
    });

const createInlineAccountSchema = (): StandardSchemaV1<
    { id: string; openedAt: string },
    { id: string; openedAt: Date }
> => ({
    '~standard': {
        version: 1,
        vendor: 'zod',
        validate: (value) => {
            const raw = value as { id?: unknown; openedAt?: unknown };
            if (typeof raw?.id !== 'string' || typeof raw?.openedAt !== 'string') {
                return { issues: [{ message: 'Invalid payload' }] };
            }
            return { value: { id: raw.id.trim(), openedAt: new Date(raw.openedAt) } };
        },
    },
});

function SharedAccountsObserver({ onData }: { onData?: (data: string[] | undefined) => void }) {
    const res = useResource<string[]>('/accounts');
    onData?.(res.data);
    return <span>{res.data?.join(',')}</span>;
}

describe('useResource', () => {
    it('fetches a static URL automatically using the shorthand overload', async () => {
        const transport: HttpTransport = {
            send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
            }),
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(() => useResource<Array<{ id: string; alias: string }>>('/accounts'), {
            wrapper,
        });
        await waitUntil(() => result.current.isSuccess);

        expect({
            status: result.current.status,
            isLoading: result.current.isLoading,
            data: result.current.data,
        }).toEqual({
            status: 'success',
            isLoading: false,
            data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
        });
    });

    it('supports declarative ResourceRequest objects with params, headers, credentials, parse mapper, and inline stability', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: [{ id: 'mov-1', rawUrl: req.url }],
        }));
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );
        const { result, rerender } = renderHook(
            ({ type }: { type: 'DEBIT' | 'CREDIT' }) =>
                useResource(
                    {
                        url: '/movements',
                        params: { type },
                        headers: { 'X-Channel': 'web' },
                        credentials: 'include',
                    },
                    {
                        parse: (raw) =>
                            (raw as Array<{ id: string; rawUrl: string }>).map((item) => ({
                                id: item.id,
                                source: item.rawUrl,
                            })),
                    },
                ),
            { initialProps: { type: 'DEBIT' as 'DEBIT' | 'CREDIT' }, wrapper },
        );

        await waitUntil(() => result.current.data?.[0]?.source.endsWith('type=DEBIT') === true);
        const debitData = result.current.data;
        const firstRequest = send.mock.calls[0]?.[0];
        rerender({ type: 'DEBIT' });
        const callsAfterEquivalentRerender = send.mock.calls.length;
        rerender({ type: 'CREDIT' });
        await waitUntil(() => result.current.data?.[0]?.source.endsWith('type=CREDIT') === true);
        const creditData = result.current.data;

        expect({
            debitData,
            creditData,
            callsAfterEquivalentRerender,
            totalCalls: send.mock.calls.length,
            firstRequest,
        }).toEqual({
            debitData: [{ id: 'mov-1', source: 'http://bank.local/api/movements?type=DEBIT' }],
            creditData: [{ id: 'mov-1', source: 'http://bank.local/api/movements?type=CREDIT' }],
            callsAfterEquivalentRerender: 1,
            totalCalls: 2,
            firstRequest: expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        });
    });

    it('aborts the previous unshared request when the URL changes mid-flight', async () => {
        const capturedSignals: AbortSignal[] = [];
        const resolvers: Array<(res: RawResponse) => void> = [];
        const transport: HttpTransport = {
            send: (req) => {
                if (req.signal) {
                    capturedSignals.push(req.signal);
                }
                return new Promise<RawResponse>((resolve, reject) => {
                    req.signal?.addEventListener('abort', () => {
                        reject(new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted' }));
                    });
                    resolvers.push(resolve);
                });
            },
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );
        const { result, rerender } = renderHook(
            ({ id }: { id: string }) => useResource<{ id: string }>(`/accounts/${id}`),
            { initialProps: { id: 'acc-1' }, wrapper },
        );

        await waitUntil(() => capturedSignals.length === 1);
        const loadingFirst = result.current.isLoading;
        rerender({ id: 'acc-2' });
        await waitUntil(() => capturedSignals.length === 2);
        await act(async () => {
            resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: { id: 'acc-2' } });
        });
        await waitUntil(() => result.current.data?.id === 'acc-2');

        expect({
            loadingFirst,
            firstAborted: capturedSignals[0]?.aborted,
            dispatchedCount: capturedSignals.length,
            data: result.current.data,
        }).toEqual({
            loadingFirst: true,
            firstAborted: true,
            dispatchedCount: 2,
            data: { id: 'acc-2' },
        });
    });

    it('does not abort a shared cached request when one sibling unmounts while another still observes it', async () => {
        let capturedSignal: AbortSignal | undefined;
        let resolveFetch: ((res: RawResponse) => void) | undefined;
        const transport: HttpTransport = {
            send: (req) => {
                capturedSignal = req.signal;
                return new Promise<RawResponse>((resolve) => {
                    resolveFetch = resolve;
                });
            },
        };
        let secondData: string[] | undefined;
        const { rerender, unmount } = render(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <SharedAccountsObserver />
                <SharedAccountsObserver
                    onData={(data) => {
                        secondData = data;
                    }}
                />
            </HttpPlatformProvider>,
        );
        await waitUntil(() => capturedSignal !== undefined);

        rerender(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <SharedAccountsObserver
                    onData={(data) => {
                        secondData = data;
                    }}
                />
            </HttpPlatformProvider>,
        );
        const abortedAfterSiblingUnmount = capturedSignal?.aborted;
        await act(async () => {
            resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        });
        await waitUntil(() => secondData !== undefined);
        unmount();

        expect({ abortedAfterSiblingUnmount, secondData }).toEqual({
            abortedAfterSiblingUnmount: false,
            secondData: ['acc-1'],
        });
    });

    it('completes cleanly under React StrictMode double mount/unmount/remount', async () => {
        const transport: HttpTransport = {
            send: async (req) => {
                await new Promise((resolve) => setTimeout(resolve, 5));
                if (req.signal?.aborted) {
                    throw new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted' });
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: ['acc-strict'],
                };
            },
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <StrictMode>
                <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                    {children}
                </HttpPlatformProvider>
            </StrictMode>
        );

        const { result } = renderHook(() => useResource<string[]>('/accounts'), { wrapper });
        await waitUntil(() => result.current.isSuccess);

        expect({ isSuccess: result.current.isSuccess, data: result.current.data }).toEqual({
            isSuccess: true,
            data: ['acc-strict'],
        });
    });

    it('keeps shorthand URLs with distinct query strings in separate cache entries', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () => ({
                active: useResource<string>('/accounts?status=active'),
                blocked: useResource<string>('/accounts?status=blocked'),
            }),
            { wrapper },
        );
        await waitUntil(() => result.current.active.isSuccess && result.current.blocked.isSuccess);

        expect({
            calls: send.mock.calls.length,
            activeData: result.current.active.data,
            blockedData: result.current.blocked.data,
        }).toEqual({
            calls: 2,
            activeData: 'http://bank.local/api/accounts?status=active',
            blockedData: 'http://bank.local/api/accounts?status=blocked',
        });
    });

    it('passes a stable key snapshot to custom fetchers and auto-unwraps HttpResponse on reload()', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );
        const filter = { status: 'active' };
        const { result } = renderHook(
            () =>
                useResource(['/accounts', filter] as const, (http, [url, params]) => http.get<string>(url, { params })),
            { wrapper },
        );
        await waitUntil(() => result.current.isSuccess);

        filter.status = 'mutated';
        await act(async () => {
            await result.current.reload();
        });

        expect(send).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ url: 'http://bank.local/api/accounts?status=active' }),
        );
    });

    it('stays idle without fetching when input is null', () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>();
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(() => useResource<{ id: string }>(null), { wrapper });

        expect({ status: result.current.status, calls: send.mock.calls.length }).toEqual({
            status: 'idle',
            calls: 0,
        });
    });

    it('skips fetching while enabled is false and fetches once enabled becomes true', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'acc-1' },
        });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );
        const { result, rerender } = renderHook(
            ({ enabled }: { enabled: boolean }) => useResource<{ id: string }>('/accounts/acc-1', { enabled }),
            { initialProps: { enabled: false }, wrapper },
        );

        const callsWhileDisabled = send.mock.calls.length;
        rerender({ enabled: true });
        await waitUntil(() => result.current.data !== undefined);

        expect({
            callsWhileDisabled,
            callsAfterEnabled: send.mock.calls.length,
            data: result.current.data,
        }).toEqual({
            callsWhileDisabled: 0,
            callsAfterEnabled: 1,
            data: { id: 'acc-1' },
        });
    });

    it('surfaces normalized HttpError when the request fails', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 500,
                ok: false,
                headers: new Headers(),
                data: { message: 'Temporary error' },
            }),
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(() => useResource<{ ok: boolean }>('/accounts'), { wrapper });
        await waitUntil(() => result.current.isError);

        expect({
            isError: result.current.isError,
            message: result.current.error?.message,
        }).toEqual({
            isError: true,
            message: 'HTTP request failed with status 500',
        });
    });

    it('forces a fresh network request on reload() and recovers cleanly after a transient failure', async () => {
        let count = 0;
        const transport: HttpTransport = {
            send: async () => {
                count += 1;
                if (count === 1) {
                    return { status: 500, ok: false, headers: new Headers(), data: { message: 'Temporary error' } };
                }
                return { status: 200, ok: true, headers: new Headers(), data: { ok: true } };
            },
        };
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );
        const { result } = renderHook(() => useResource<{ ok: boolean }>('/accounts'), { wrapper });
        await waitUntil(() => result.current.isError);

        await act(async () => {
            await result.current.reload();
        });

        expect({
            isSuccess: result.current.isSuccess,
            error: result.current.error,
            data: result.current.data,
        }).toEqual({
            isSuccess: true,
            error: undefined,
            data: { ok: true },
        });
    });

    it('stabilizes inline Standard Schemas created per render via ParseHolder without re-fetching', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: '  acc-1  ', openedAt: '2026-05-01T00:00:00.000Z' },
        });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport: { send } }}>
                {children}
            </HttpPlatformProvider>
        );
        const { result, rerender } = renderHook(
            ({ tick }: { tick: number }) => {
                void tick;
                return useResource('/accounts/1', { parse: createInlineAccountSchema() });
            },
            { initialProps: { tick: 1 }, wrapper },
        );
        await waitUntil(() => result.current.isSuccess);
        const firstData = result.current.data;
        rerender({ tick: 2 });
        rerender({ tick: 3 });

        expect({
            fetchCount: send.mock.calls.length,
            sameDataSnapshot: result.current.data === firstData,
            id: result.current.data?.id,
            isDate: result.current.data?.openedAt instanceof Date,
        }).toEqual({
            fetchCount: 1,
            sameDataSnapshot: true,
            id: 'acc-1',
            isDate: true,
        });
    });

    it('infers Standard Schema output types ahead of callable ArkType return types in React hooks', () => {
        interface ArkErrors {
            readonly summary: string;
        }
        type ArkAccountSchema = ((data: unknown) => { id: string } | ArkErrors) &
            StandardSchemaV1<{ id: string }, { id: string }>;
        const arkSchema = {} as ArkAccountSchema;

        const checkTypes = () => ({
            resource: useResource('/accounts/1', { parse: arkSchema }),
            mutation: useMutation({
                request: (alias: string) => ({ url: '/accounts', method: 'POST', body: { alias } }),
                parse: arkSchema,
            }),
        });

        expectTypeOf<ReturnType<typeof checkTypes>>().toEqualTypeOf<{
            resource: HttpResourceResult<{ id: string }>;
            mutation: HttpMutationResult<string, { id: string }>;
        }>();
    });
});
