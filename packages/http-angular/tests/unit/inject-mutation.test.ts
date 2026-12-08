import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    injectHttpDelete,
    injectHttpGet,
    injectHttpPost,
    injectHttpPut,
    injectMutation,
    provideHttpPlatform,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('injectMutation & REST mutation helpers', () => {
    it('executes injectHttpPost and automatically invalidates observed GET resources', async () => {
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
            injectHttpGet<Array<{ id: string; amount: number }>>('/movements'),
        );
        const createMovement = TestBed.runInInjectionContext(() =>
            injectHttpPost<{ id: string; amount: number }, { amount: number }>('/movements', {
                invalidates: ['/movements'],
            }),
        );

        TestBed.tick();
        await flushMicrotasks();
        expect(list.data()).toHaveLength(1);

        const created = await createMovement.mutateAsync({ amount: 250 });

        expect(created).toEqual({ id: 'mov-2', amount: 250 });
        expect(createMovement.isSuccess()).toBe(true);
        expect(createMovement.data()).toEqual({ id: 'mov-2', amount: 250 });
        expect(list.data()).toHaveLength(2);
    });

    it('supports PUT and dynamic URL DELETE mutations', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: req.method === 'DELETE' ? 204 : 200,
            ok: true,
            headers: new Headers(),
            data: req.method === 'DELETE' ? null : { updated: true },
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const updateAccount = TestBed.runInInjectionContext(() =>
            injectHttpPut<{ updated: boolean }, { id: string; alias: string }>((body) => `/accounts/${body.id}`),
        );
        const deleteMovement = TestBed.runInInjectionContext(() =>
            injectHttpDelete<null, string>((id) => `/movements/${id}`),
        );

        await updateAccount.mutateAsync({ id: 'acc-1', alias: 'Ahorros' });
        await deleteMovement.mutateAsync('mov-9');

        expect(send).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                method: 'PUT',
                url: 'http://bank.local/api/accounts/acc-1',
            }),
        );
        expect(send).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                method: 'DELETE',
                url: 'http://bank.local/api/movements/mov-9',
            }),
        );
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
            injectHttpPost<unknown, { amount: number }>('/movements'),
        );

        createMovement.mutate({ amount: -10 });
        await flushMicrotasks();

        expect(createMovement.isError()).toBe(true);
        expect(createMovement.error()?.status).toBe(400);
        expect(createMovement.error()?.message).toBe('Amount must be greater than zero');

        createMovement.reset();
        expect(createMovement.status()).toBe('idle');
        expect(createMovement.error()).toBeUndefined();
    });

    it('supports custom injectMutation callbacks and cleans up subscription on injector destroy', async () => {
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

        // Destroyed scope's signal should not have received the stale post-destroy success transition.
        expect(submit.status()).toBe('loading');
    });
});
