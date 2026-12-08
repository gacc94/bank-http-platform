import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    injectHttpGet,
    injectResource,
    provideHttpPlatform,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('injectHttpGet & injectResource', () => {
    it('fetches a static GET endpoint automatically and exposes reactive Signals', async () => {
        const transport: HttpTransport = {
            send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
            }),
        };

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });

        const accounts = TestBed.runInInjectionContext(() =>
            injectHttpGet<Array<{ id: string; alias: string }>>('/accounts'),
        );

        TestBed.tick();
        await flushMicrotasks();

        expect(accounts.status()).toBe('success');
        expect(accounts.isSuccess()).toBe(true);
        expect(accounts.isLoading()).toBe(false);
        expect(accounts.data()).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
    });

    it('reacts to Signal URL changes and aborts the previous unshared in-flight request', async () => {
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

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });

        const accountId = signal('acc-1');
        const detail = TestBed.runInInjectionContext(() =>
            injectHttpGet<{ id: string }>(() => `/accounts/${accountId()}`),
        );

        TestBed.tick();
        expect(detail.isLoading()).toBe(true);
        expect(capturedSignals).toHaveLength(1);

        accountId.set('acc-2');
        TestBed.tick();

        expect(capturedSignals[0]?.aborted).toBe(true);
        expect(capturedSignals).toHaveLength(2);

        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: { id: 'acc-2' } });
        await flushMicrotasks();

        expect(detail.status()).toBe('success');
        expect(detail.data()).toEqual({ id: 'acc-2' });
    });

    it('does not abort a shared cached request when one observer destroys while another still observes it', async () => {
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

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });

        const parentInjector = TestBed.inject(EnvironmentInjector);
        const firstScope = createEnvironmentInjector([], parentInjector);
        const secondScope = createEnvironmentInjector([], parentInjector);

        runInInjectionContext(firstScope, () => injectHttpGet<string[]>('/accounts'));
        const secondAccounts = runInInjectionContext(secondScope, () => injectHttpGet<string[]>('/accounts'));
        TestBed.tick();

        firstScope.destroy();
        expect(capturedSignal?.aborted).toBe(false);

        resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        await flushMicrotasks();

        expect(secondAccounts.data()).toEqual(['acc-1']);
        secondScope.destroy();
    });

    it('skips fetching and stays idle when urlOrFn returns null/undefined or enabled() is false', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'acc-1' },
        });

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const selectedId = signal<string | null>(null);
        const enabled = signal(false);
        const detail = TestBed.runInInjectionContext(() =>
            injectHttpGet<{ id: string }>(() => (selectedId() ? `/accounts/${selectedId()}` : null), {
                enabled: () => enabled(),
            }),
        );

        TestBed.tick();
        expect(send).not.toHaveBeenCalled();
        expect(detail.status()).toBe('idle');

        selectedId.set('acc-1');
        TestBed.tick();
        expect(send).not.toHaveBeenCalled();

        enabled.set(true);
        TestBed.tick();
        await flushMicrotasks();

        expect(send).toHaveBeenCalledTimes(1);
        expect(detail.data()).toEqual({ id: 'acc-1' });
    });

    it('derives distinct cache keys automatically for reactive query params', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const type = signal<'DEBIT' | 'CREDIT'>('DEBIT');
        const movements = TestBed.runInInjectionContext(() =>
            injectHttpGet<string>('/movements', {
                params: () => ({ type: type() }),
            }),
        );

        TestBed.tick();
        await flushMicrotasks();
        expect(movements.data()).toBe('http://bank.local/api/movements?type=DEBIT');

        type.set('CREDIT');
        TestBed.tick();
        await flushMicrotasks();
        expect(movements.data()).toBe('http://bank.local/api/movements?type=CREDIT');
        expect(send).toHaveBeenCalledTimes(2);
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

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });

        const resource = TestBed.runInInjectionContext(() => injectHttpGet<{ ok: boolean }>('/accounts'));

        TestBed.tick();
        await flushMicrotasks();
        expect(resource.isError()).toBe(true);
        expect(resource.error()?.message).toBe('Temporary error');

        await resource.reload();
        expect(resource.isSuccess()).toBe(true);
        expect(resource.error()).toBeUndefined();
        expect(resource.data()).toEqual({ ok: true });
    });

    it('supports custom keys and fetchers via injectResource', async () => {
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform({
                    baseUrl: 'http://bank.local/api',
                    transport: {
                        send: async () => ({
                            status: 200,
                            ok: true,
                            headers: new Headers(),
                            data: { total: 4 },
                        }),
                    },
                }),
            ],
        });

        const summary = TestBed.runInInjectionContext(() =>
            injectResource(['/accounts', { summary: true }], async (http, abortSignal) => {
                const res = await http.get<{ total: number }>('/accounts', { signal: abortSignal });
                return res.data.total;
            }),
        );

        TestBed.tick();
        await flushMicrotasks();

        expect(summary.data()).toBe(4);
    });
});
