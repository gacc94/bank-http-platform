import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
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
    it('executes mutateAsync() and automatically invalidates observed resources', async () => {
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
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });

        const list = TestBed.runInInjectionContext(() =>
            injectResource('/movements', async (http, abortSignal) => {
                const res = await http.get<Array<{ id: string; amount: number }>>('/movements', {
                    signal: abortSignal,
                });
                return res.data;
            }),
        );
        const createMovement = TestBed.runInInjectionContext(() =>
            injectMutation<{ amount: number }, { id: string; amount: number }>(
                async (http, payload) => {
                    const res = await http.post<{ id: string; amount: number }>('/movements', payload);
                    return res.data;
                },
                { invalidates: ['/movements'] },
            ),
        );

        TestBed.tick();
        await flushAsync();
        expect(list.data()).toHaveLength(1);

        const created = await createMovement.mutateAsync({ amount: 250 });

        expect(created).toEqual({ id: 'mov-2', amount: 250 });
        expect(createMovement.isSuccess()).toBe(true);
        expect(createMovement.data()).toEqual({ id: 'mov-2', amount: 250 });
        expect(list.data()).toHaveLength(2);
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
            injectMutation<{ amount: number }, unknown>(async (http, payload) => {
                const res = await http.post('/movements', payload);
                return res.data;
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
            injectMutation<number, { id: string }>(
                async (http, amount) => (await http.post<{ id: string }>('/movements', { amount })).data,
                {
                    onSuccess: () => {
                        throw callbackFailure;
                    },
                    onCallbackError,
                },
            ),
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
        const submit = runInInjectionContext(formScope, () =>
            injectMutation<number, string>(async (http, amount) => {
                const res = await http.post<{ id: string }>('/movements', { amount });
                return res.data.id;
            }),
        );

        const pending = submit.mutateAsync(500);
        expect(submit.isPending()).toBe(true);

        formScope.destroy();
        resolveWrite?.({ status: 201, ok: true, headers: new Headers(), data: { id: 'mov-500' } });
        await pending;

        expect(submit.status()).toBe('loading');
    });
});
