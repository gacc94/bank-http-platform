import { act, render, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpPlatformProvider,
    useMutation,
    useResource,
    type HttpMutationCallbackPhase,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const callbackErrorWrapper = ({ children }: { children: ReactNode }) => (
    <HttpPlatformProvider
        config={{
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 201,
                    ok: true,
                    headers: new Headers(),
                    data: { id: 'mov-7' },
                }),
            },
        }}
    >
        {children}
    </HttpPlatformProvider>
);

describe('useMutation', () => {
    it('executes declarative request mutations with parse mapper and invalidates observed resources', async () => {
        const movements = [{ id: 'mov-1', amount: 100 }];
        const onSuccess = vi.fn<(created: { id: string; amount: number }) => void>();
        const transport: HttpTransport = {
            send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => {
                if (req.method === 'POST') {
                    const created = { id: 'mov-2', ...(req.body as { amount: number }) };
                    movements.push(created);
                    return { status: 201, ok: true, headers: new Headers(), data: created };
                }
                return { status: 200, ok: true, headers: new Headers(), data: [...movements] };
            }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () => ({
                list: useResource<Array<{ id: string; amount: number }>>('/movements'),
                createMovement: useMutation({
                    request: (payload: { amount: number }) => ({
                        url: '/movements',
                        method: 'POST',
                        body: payload,
                    }),
                    parse: (raw: unknown) => raw as { id: string; amount: number },
                    invalidates: ['/movements'],
                    onSuccess,
                }),
            }),
            { wrapper },
        );

        await waitFor(() => {
            expect(result.current.list.data).toHaveLength(1);
        });

        let created: { id: string; amount: number } | undefined;
        await act(async () => {
            created = await result.current.createMovement.mutateAsync({ amount: 250 });
        });

        expect(created).toEqual({ id: 'mov-2', amount: 250 });
        expect(result.current.createMovement.isSuccess).toBe(true);
        expect(result.current.createMovement.data).toEqual({ id: 'mov-2', amount: 250 });
        expect(result.current.list.data).toHaveLength(2);
        expect(onSuccess).toHaveBeenCalledWith({ id: 'mov-2', amount: 250 }, { amount: 250 });
    });

    it('auto-unwraps HttpResponse returned directly by mutationFn without async/await boilerplate', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 201,
                ok: true,
                headers: new Headers(),
                data: { id: 'mov-10' },
            }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationFn: (amount: number, http) => http.post<{ id: string }>('/movements', { amount }),
                }),
            { wrapper },
        );

        let data: { id: string } | undefined;
        await act(async () => {
            data = await result.current.mutateAsync(50);
        });

        expect(data).toEqual({ id: 'mov-10' });
        expect(result.current.data).toEqual({ id: 'mov-10' });
    });

    it('uses the latest props/callbacks across re-renders without resetting mutation state', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 201,
                ok: true,
                headers: new Headers(),
                data: { id: 'mov-11' },
            }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const log: string[] = [];
        const { result, rerender } = renderHook(
            ({ label }: { label: string }) =>
                useMutation<number, { id: string }>({
                    request: (amount) => ({ url: '/movements', body: { amount } }),
                    onSuccess: (created) => {
                        log.push(`${label}:${created.id}`);
                    },
                }),
            { initialProps: { label: 'v1' }, wrapper },
        );

        rerender({ label: 'v2' });

        await act(async () => {
            await result.current.mutateAsync(75);
        });

        expect(log).toEqual(['v2:mov-11']);
        expect(result.current.isSuccess).toBe(true);

        // Subsequent parent re-render keeps the completed mutation state intact.
        rerender({ label: 'v3' });
        expect(result.current.data).toEqual({ id: 'mov-11' });
    });

    it('captures errors in error state safely on mutate() without unhandled rejections and resets cleanly', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 400,
                ok: false,
                headers: new Headers(),
                data: { message: 'Amount must be greater than zero' },
            }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () =>
                useMutation<{ amount: number }, unknown>({
                    request: (payload) => ({ url: '/movements', body: payload }),
                }),
            { wrapper },
        );

        act(() => {
            result.current.mutate({ amount: -10 });
        });

        await waitFor(() => {
            expect(result.current.isError).toBe(true);
        });
        expect(result.current.error?.status).toBe(400);
        expect(result.current.error?.message).toBe('Amount must be greater than zero');

        act(() => {
            result.current.reset();
        });
        expect(result.current.status).toBe('idle');
        expect(result.current.error).toBeUndefined();
    });

    it('forwards onCallbackError when onSuccess throws without reverting success state', async () => {
        const callbackFailure = new Error('toast failed');
        const onCallbackError = vi.fn<(error: unknown, phase: HttpMutationCallbackPhase, vars: number) => void>();

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationFn: (amount: number, http) => http.post<{ id: string }>('/movements', { amount }),
                    onSuccess: () => {
                        throw callbackFailure;
                    },
                    onCallbackError,
                }),
            { wrapper: callbackErrorWrapper },
        );

        await act(async () => {
            await result.current.mutateAsync(100);
        });

        expect(result.current.isSuccess).toBe(true);
        expect(onCallbackError).toHaveBeenCalledWith(callbackFailure, 'onSuccess', 100);
    });

    it('suppresses onSuccess after unmount while still invalidating shared cached resources', async () => {
        const movements = [{ id: 'mov-1', amount: 100 }];
        let resolveWrite: ((value: RawResponse) => void) | undefined;
        const onSuccess = vi.fn<(data: { id: string; amount: number }, vars: number) => void>();

        const transport: HttpTransport = {
            send: (req) => {
                if (req.method === 'POST') {
                    return new Promise<RawResponse>((resolve) => {
                        resolveWrite = resolve;
                    });
                }
                return Promise.resolve({
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [...movements],
                });
            },
        };

        let listCount = 0;
        let triggerWrite: ((amount: number) => Promise<{ id: string; amount: number }>) | undefined;

        function MovementsList() {
            const list = useResource<Array<{ id: string; amount: number }>>('/movements');
            listCount = list.data?.length ?? 0;
            return <span>{listCount}</span>;
        }

        function MovementForm() {
            const create = useMutation<number, { id: string; amount: number }>({
                request: (amount) => ({ url: '/movements', body: { amount } }),
                invalidates: ['/movements'],
                onSuccess,
            });
            triggerWrite = create.mutateAsync;
            return null;
        }

        const { rerender } = render(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <MovementsList />
                <MovementForm />
            </HttpPlatformProvider>,
        );

        await waitFor(() => {
            expect(listCount).toBe(1);
        });

        const pending = triggerWrite!(300);

        // Unmount the form modal while POST is still in flight.
        rerender(
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                <MovementsList />
            </HttpPlatformProvider>,
        );

        const created = { id: 'mov-2', amount: 300 };
        movements.push(created);
        await act(async () => {
            resolveWrite?.({ status: 201, ok: true, headers: new Headers(), data: created });
            await pending;
        });

        expect(onSuccess).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(listCount).toBe(2);
        });
    });

    it('suppresses onError when an in-flight mutation fails after unmount', async () => {
        let resolveWrite: ((value: RawResponse) => void) | undefined;
        const onError = vi.fn<(error: unknown, vars: number) => void>();

        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveWrite = resolve;
                }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result, unmount } = renderHook(
            () =>
                useMutation<number, unknown>({
                    request: (amount) => ({ url: '/movements', body: { amount } }),
                    onError,
                }),
            { wrapper },
        );

        act(() => {
            result.current.mutate(999);
        });
        unmount();

        resolveWrite?.({
            status: 422,
            ok: false,
            headers: new Headers(),
            data: { message: 'Insufficient funds' },
        });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(onError).not.toHaveBeenCalled();
    });

    it('invokes onSuccess reliably under React StrictMode after synthetic remount', async () => {
        const onSuccess = vi.fn<(created: { id: string }) => void>();
        const transport: HttpTransport = {
            send: async () => ({
                status: 201,
                ok: true,
                headers: new Headers(),
                data: { id: 'mov-strict' },
            }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <StrictMode>
                <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                    {children}
                </HttpPlatformProvider>
            </StrictMode>
        );

        const { result } = renderHook(
            () =>
                useMutation<number, { id: string }>({
                    request: (amount) => ({ url: '/movements', body: { amount } }),
                    onSuccess,
                }),
            { wrapper },
        );

        await act(async () => {
            await result.current.mutateAsync(100);
        });

        expect(onSuccess).toHaveBeenCalledTimes(1);
        expect(onSuccess).toHaveBeenCalledWith({ id: 'mov-strict' }, 100);
    });
});
