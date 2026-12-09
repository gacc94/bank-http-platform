import { act, render, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    HttpPlatformProvider,
    useResource,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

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

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true);
        });

        expect(result.current.status).toBe('success');
        expect(result.current.isLoading).toBe(false);
        expect(result.current.data).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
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

        await waitFor(() => {
            expect(result.current.data).toEqual([
                { id: 'mov-1', source: 'http://bank.local/api/movements?type=DEBIT' },
            ]);
        });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenLastCalledWith(
            expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        );

        // Re-rendering with a fresh inline object having equivalent values must NOT re-fetch.
        rerender({ type: 'DEBIT' });
        expect(send).toHaveBeenCalledTimes(1);

        rerender({ type: 'CREDIT' });
        await waitFor(() => {
            expect(result.current.data).toEqual([
                { id: 'mov-1', source: 'http://bank.local/api/movements?type=CREDIT' },
            ]);
        });
        expect(send).toHaveBeenCalledTimes(2);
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
            {
                initialProps: { id: 'acc-1' },
                wrapper,
            },
        );

        await waitFor(() => {
            expect(capturedSignals).toHaveLength(1);
        });
        expect(result.current.isLoading).toBe(true);

        rerender({ id: 'acc-2' });
        await waitFor(() => {
            expect(capturedSignals).toHaveLength(2);
        });
        expect(capturedSignals[0]?.aborted).toBe(true);

        await act(async () => {
            resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: { id: 'acc-2' } });
        });

        await waitFor(() => {
            expect(result.current.data).toEqual({ id: 'acc-2' });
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

        await waitFor(() => {
            expect(capturedSignal).toBeDefined();
        });

        // Unmount the first observer while the second stays mounted.
        rerender(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <SharedAccountsObserver
                    onData={(data) => {
                        secondData = data;
                    }}
                />
            </HttpPlatformProvider>,
        );

        expect(capturedSignal?.aborted).toBe(false);

        await act(async () => {
            resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        });

        await waitFor(() => {
            expect(secondData).toEqual(['acc-1']);
        });

        unmount();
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

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true);
        });
        expect(result.current.data).toEqual(['acc-strict']);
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

        await waitFor(() => {
            expect(result.current.active.isSuccess && result.current.blocked.isSuccess).toBe(true);
        });

        expect(send).toHaveBeenCalledTimes(2);
        expect(result.current.active.data).toBe('http://bank.local/api/accounts?status=active');
        expect(result.current.blocked.data).toBe('http://bank.local/api/accounts?status=blocked');
    });

    it('passes a stable key snapshot to custom fetchers and auto-unwraps HttpResponse without signal plumbing', async () => {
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

        await waitFor(() => {
            expect(result.current.data).toBe('http://bank.local/api/accounts?status=active');
        });

        filter.status = 'mutated';
        await act(async () => {
            await result.current.reload();
        });

        // The reload() dispatched by the original cached Resource used its snapshotted key.
        expect(send).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ url: 'http://bank.local/api/accounts?status=active' }),
        );
    });

    it('skips fetching and stays idle when input is null/empty or enabled is false', async () => {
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
            ({ id, enabled }: { id: string | null; enabled: boolean }) =>
                useResource<{ id: string }>(id ? `/accounts/${id}` : null, { enabled }),
            { initialProps: { id: null as string | null, enabled: false }, wrapper },
        );

        expect(result.current.status).toBe('idle');
        expect(send).not.toHaveBeenCalled();

        rerender({ id: 'acc-1', enabled: false });
        expect(send).not.toHaveBeenCalled();

        rerender({ id: 'acc-1', enabled: true });
        await waitFor(() => {
            expect(result.current.data).toEqual({ id: 'acc-1' });
        });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('forces a fresh network request on reload() and surfaces normalized HttpError on failure', async () => {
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

        await waitFor(() => {
            expect(result.current.isError).toBe(true);
        });
        expect(result.current.error?.message).toBe('Temporary error');

        await act(async () => {
            await result.current.reload();
        });

        expect(result.current.isSuccess).toBe(true);
        expect(result.current.error).toBeUndefined();
        expect(result.current.data).toEqual({ ok: true });
    });
});
