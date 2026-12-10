import {
    createEnvironmentInjector,
    EnvironmentInjector,
    inject,
    InjectionToken,
    runInInjectionContext,
    type Injector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    HTTP_PLATFORM_CLIENT,
    createPlatformClient,
    injectMutation,
    injectResource,
    provideHttpPlatform,
    type HttpMutationCallbackPhase,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const flushAsync = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('injectMutation', () => {
    it('executes declarative request mutations via factory callback with DI support and invalidates observed resources', async () => {
        const NOTIFIER = new InjectionToken<(id: string) => void>('NOTIFIER');
        const notified: string[] = [];
        const movements = [{ id: 'mov-1', amount: 100 }];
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
        TestBed.configureTestingModule({
            providers: [
                { provide: NOTIFIER, useValue: (id: string) => notified.push(id) },
                provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport }),
            ],
        });
        const list = TestBed.runInInjectionContext(() =>
            injectResource<Array<{ id: string; amount: number }>>('/movements'),
        );
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation(() => {
                const notify = inject(NOTIFIER);
                return {
                    request: (payload: { amount: number }) => ({
                        url: '/movements',
                        method: 'POST' as const,
                        body: payload,
                    }),
                    parse: (raw) => raw as { id: string; amount: number },
                    invalidates: ['/movements'],
                    onSuccess: (created) => notify(created.id),
                };
            }),
        );
        TestBed.tick();
        await flushAsync();

        const created = await createMovement.mutateAsync({ amount: 250 });

        expect({
            created,
            isSuccess: createMovement.isSuccess(),
            mutationData: createMovement.data(),
            listLength: list.data()?.length,
            notified,
        }).toEqual({
            created: { id: 'mov-2', amount: 250 },
            isSuccess: true,
            mutationData: { id: 'mov-2', amount: 250 },
            listLength: 2,
            notified: ['mov-2'],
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
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation(() => ({
                mutationFn: (amount: number, http) => http.post<{ id: string }>('/movements', { amount }),
            })),
        );

        const data = await createMovement.mutateAsync(50);

        expect({ returned: data, signalData: createMovement.data() }).toEqual({
            returned: { id: 'mov-10' },
            signalData: { id: 'mov-10' },
        });
    });

    it('captures errors in error() Signal safely without unhandled rejections on mutate()', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 400,
                ok: false,
                headers: new Headers(),
                data: { message: 'Amount must be greater than zero' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation<{ amount: number }, unknown>({
                request: (payload) => ({ url: '/movements', body: payload }),
            }),
        );

        createMovement.mutate({ amount: -10 });
        await flushAsync();

        expect({
            isError: createMovement.isError(),
            status: createMovement.error()?.status,
            message: createMovement.error()?.message,
        }).toEqual({
            isError: true,
            status: 400,
            message: 'Amount must be greater than zero',
        });
    });

    it('restores idle state and clears error() Signal when reset() is called after a failure', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 400,
                ok: false,
                headers: new Headers(),
                data: { message: 'Amount must be greater than zero' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation<{ amount: number }, unknown>({
                request: (payload) => ({ url: '/movements', body: payload }),
            }),
        );
        createMovement.mutate({ amount: -10 });
        await flushAsync();

        createMovement.reset();

        expect({ status: createMovement.status(), error: createMovement.error() }).toEqual({
            status: 'idle',
            error: undefined,
        });
    });

    it('forwards onCallbackError so post-success callback failures remain observable without reverting success', async () => {
        const callbackFailure = new Error('toast failed');
        const onCallbackError = vi.fn<(error: unknown, phase: HttpMutationCallbackPhase, vars: number) => void>();
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform({
                    baseUrl: 'http://bank.local/api',
                    transport: {
                        send: async () => ({
                            status: 201,
                            ok: true,
                            headers: new Headers(),
                            data: { id: 'mov-7' },
                        }),
                    },
                }),
            ],
        });
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation({
                mutationFn: (amount: number, http) => http.post<{ id: string }>('/movements', { amount }),
                onSuccess: () => {
                    throw callbackFailure;
                },
                onCallbackError,
            }),
        );

        const data = await createMovement.mutateAsync(100);

        expect({
            data,
            isSuccess: createMovement.isSuccess(),
            callbackErrorCalls: onCallbackError.mock.calls,
        }).toEqual({
            data: { id: 'mov-7' },
            isSuccess: true,
            callbackErrorCalls: [[callbackFailure, 'onSuccess', 100]],
        });
    });

    it('cleans up subscription on injector destroy so stale completions do not update destroyed state', async () => {
        let resolveWrite: ((value: RawResponse) => void) | undefined;
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveWrite = resolve;
                }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const parentInjector = TestBed.inject(EnvironmentInjector);
        const formScope = createEnvironmentInjector([], parentInjector);
        const submit = injectMutation(
            () => ({
                request: (amount: number) => ({ url: '/movements', body: { amount } }),
                parse: (raw) => (raw as { id: string }).id,
            }),
            { injector: formScope },
        );

        const pending = submit.mutateAsync(500);
        const pendingBeforeDestroy = submit.isPending();
        formScope.destroy();
        resolveWrite?.({ status: 201, ok: true, headers: new Headers(), data: { id: 'mov-500' } });
        await pending;

        expect({ pendingBeforeDestroy, statusAfterDestroy: submit.status() }).toEqual({
            pendingBeforeDestroy: true,
            statusAfterDestroy: 'loading',
        });
    });

    it('suppresses onSuccess after injector destroy while still invalidating shared cached resources', async () => {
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
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const list = TestBed.runInInjectionContext(() =>
            injectResource<Array<{ id: string; amount: number }>>('/movements'),
        );
        TestBed.tick();
        await flushAsync();
        const parentInjector = TestBed.inject(EnvironmentInjector);
        const formScope = createEnvironmentInjector([], parentInjector);
        const submit = runInInjectionContext(formScope, () =>
            injectMutation<number, { id: string; amount: number }>(() => ({
                request: (amount) => ({ url: '/movements', body: { amount } }),
                invalidates: ['/movements'],
                onSuccess,
            })),
        );

        const pending = submit.mutateAsync(300);
        formScope.destroy();
        const created = { id: 'mov-2', amount: 300 };
        movements.push(created);
        resolveWrite?.({ status: 201, ok: true, headers: new Headers(), data: created });
        await pending;

        expect({ onSuccessCalls: onSuccess.mock.calls.length, listLength: list.data()?.length }).toEqual({
            onSuccessCalls: 0,
            listLength: 2,
        });
    });

    it('suppresses onError when an in-flight mutation fails after the injector has been destroyed', async () => {
        let resolveWrite: ((value: RawResponse) => void) | undefined;
        const onError = vi.fn<(error: unknown, vars: number) => void>();
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveWrite = resolve;
                }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const parentInjector = TestBed.inject(EnvironmentInjector);
        const formScope = createEnvironmentInjector([], parentInjector);
        const submit = runInInjectionContext(formScope, () =>
            injectMutation<number, unknown>({
                request: (amount) => ({ url: '/movements', body: { amount } }),
                onError,
            }),
        );

        submit.mutate(999);
        formScope.destroy();
        resolveWrite?.({
            status: 422,
            ok: false,
            headers: new Headers(),
            data: { message: 'Insufficient funds' },
        });
        await flushAsync();

        expect(onError).not.toHaveBeenCalled();
    });

    it('throws a descriptive error when given an Injector without DestroyRef', () => {
        const bareClient = createPlatformClient({
            transport: { send: async () => ({ status: 200, ok: true, headers: new Headers(), data: null }) },
        });
        const injectorWithoutDestroyRef: Injector = {
            get: <T>(token: unknown, notFoundValue?: T): T =>
                (token === HTTP_PLATFORM_CLIENT ? bareClient : notFoundValue) as T,
        };

        expect(() =>
            injectMutation(
                { request: (amount: number) => ({ url: '/movements', body: { amount } }) },
                { injector: injectorWithoutDestroyRef },
            ),
        ).toThrow(/DestroyRef/);
    });
});
