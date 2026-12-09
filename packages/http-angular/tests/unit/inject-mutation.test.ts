import {
    createEnvironmentInjector,
    EnvironmentInjector,
    inject,
    InjectionToken,
    runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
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
        expect(list.data()).toHaveLength(1);

        const created = await createMovement.mutateAsync({ amount: 250 });

        expect(created).toEqual({ id: 'mov-2', amount: 250 });
        expect(createMovement.isSuccess()).toBe(true);
        expect(createMovement.data()).toEqual({ id: 'mov-2', amount: 250 });
        expect(list.data()).toHaveLength(2);
        expect(notified).toEqual(['mov-2']);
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

        expect(data).toEqual({ id: 'mov-10' });
        expect(createMovement.data()).toEqual({ id: 'mov-10' });
    });

    it('captures errors in error() Signal safely without unhandled rejections on mutate() and resets cleanly', async () => {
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

        expect(createMovement.isError()).toBe(true);
        expect(createMovement.error()?.status).toBe(400);
        expect(createMovement.error()?.message).toBe('Amount must be greater than zero');

        createMovement.reset();
        expect(createMovement.status()).toBe('idle');
        expect(createMovement.error()).toBeUndefined();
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

        expect(data).toEqual({ id: 'mov-7' });
        expect(createMovement.isSuccess()).toBe(true);
        expect(onCallbackError).toHaveBeenCalledWith(callbackFailure, 'onSuccess', 100);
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
        expect(submit.isPending()).toBe(true);

        formScope.destroy();
        resolveWrite?.({ status: 201, ok: true, headers: new Headers(), data: { id: 'mov-500' } });
        await pending;

        expect(submit.status()).toBe('loading');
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

        // Observed list resource lives in the parent scope (e.g. MovementsPage)
        const list = TestBed.runInInjectionContext(() =>
            injectResource<Array<{ id: string; amount: number }>>('/movements'),
        );
        TestBed.tick();
        await flushAsync();
        expect(list.data()).toHaveLength(1);

        // Mutation lives in a child scope (e.g. a modal/form component that closes mid-flight)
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

        expect(onSuccess).not.toHaveBeenCalled();
        expect(list.data()).toHaveLength(2);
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
});
