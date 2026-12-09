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

const waitUntil = (predicate: () => boolean): Promise<void> =>
    waitFor(() => {
        if (!predicate()) {
            throw new Error('Condition not yet met');
        }
    });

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
        await waitUntil(() => result.current.list.data?.length === 1);

        let created: { id: string; amount: number } | undefined;
        await act(async () => {
            created = await result.current.createMovement.mutateAsync({ amount: 250 });
        });

        expect({
            created,
            isSuccess: result.current.createMovement.isSuccess,
            mutationData: result.current.createMovement.data,
            listLength: result.current.list.data?.length,
            onSuccessCalls: onSuccess.mock.calls,
        }).toEqual({
            created: { id: 'mov-2', amount: 250 },
            isSuccess: true,
            mutationData: { id: 'mov-2', amount: 250 },
            listLength: 2,
            onSuccessCalls: [[{ id: 'mov-2', amount: 250 }, { amount: 250 }]],
        });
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

        expect({ returned: data, hookData: result.current.data }).toEqual({
            returned: { id: 'mov-10' },
            hookData: { id: 'mov-10' },
        });
    });

    it('uses the latest props/callbacks across re-renders without resetting completed mutation state', async () => {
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
        rerender({ label: 'v3' });

        expect({
            log,
            isSuccess: result.current.isSuccess,
            dataAfterRerender: result.current.data,
        }).toEqual({
            log: ['v2:mov-11'],
            isSuccess: true,
            dataAfterRerender: { id: 'mov-11' },
        });
    });

    it('captures errors in error state safely on mutate() without unhandled rejections', async () => {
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
        await waitUntil(() => result.current.isError);

        expect({
            isError: result.current.isError,
            status: result.current.error?.status,
            message: result.current.error?.message,
        }).toEqual({
            isError: true,
            status: 400,
            message: 'Amount must be greater than zero',
        });
    });

    it('restores idle state and clears error when reset() is called after failure', async () => {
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
        await waitUntil(() => result.current.isError);

        act(() => {
            result.current.reset();
        });

        expect({ status: result.current.status, error: result.current.error }).toEqual({
            status: 'idle',
            error: undefined,
        });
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

        expect({
            isSuccess: result.current.isSuccess,
            callbackErrorCalls: onCallbackError.mock.calls,
        }).toEqual({
            isSuccess: true,
            callbackErrorCalls: [[callbackFailure, 'onSuccess', 100]],
        });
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
        await waitUntil(() => listCount === 1);

        const pending = triggerWrite!(300);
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
        await waitUntil(() => listCount === 2);

        expect({ onSuccessCalls: onSuccess.mock.calls.length, listCount }).toEqual({
            onSuccessCalls: 0,
            listCount: 2,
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

        expect(onSuccess.mock.calls).toEqual([[{ id: 'mov-strict' }, 100]]);
    });
});
