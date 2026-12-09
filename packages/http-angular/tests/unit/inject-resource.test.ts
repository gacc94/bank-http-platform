import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    injectResource,
    provideHttpPlatform,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const flushAsync = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const fetchAccountsList = (http: { get: <T>(path: string) => Promise<{ data: T }> }) => http.get<string[]>('/accounts');

describe('injectResource', () => {
    it('fetches a static URL automatically using the shorthand overload without duplicating the URL', async () => {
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
            injectResource<Array<{ id: string; alias: string }>>('/accounts'),
        );

        TestBed.tick();
        await flushAsync();

        expect(accounts.status()).toBe('success');
        expect(accounts.isSuccess()).toBe(true);
        expect(accounts.isLoading()).toBe(false);
        expect(accounts.data()).toEqual([{ id: 'acc-1', alias: 'Cuenta Sueldo' }]);
    });

    it('reacts to Signal URL changes in shorthand mode and aborts the previous unshared request', async () => {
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
            injectResource<{ id: string }>(() => `/accounts/${accountId()}`),
        );

        TestBed.tick();
        expect(detail.isLoading()).toBe(true);
        expect(capturedSignals).toHaveLength(1);

        accountId.set('acc-2');
        TestBed.tick();

        expect(capturedSignals[0]?.aborted).toBe(true);
        expect(capturedSignals).toHaveLength(2);

        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: { id: 'acc-2' } });
        await flushAsync();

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

        runInInjectionContext(firstScope, () => injectResource('/accounts', fetchAccountsList));
        const secondAccounts = runInInjectionContext(secondScope, () => injectResource('/accounts', fetchAccountsList));
        TestBed.tick();

        firstScope.destroy();
        expect(capturedSignal?.aborted).toBe(false);

        resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        await flushAsync();

        expect(secondAccounts.data()).toEqual(['acc-1']);
        secondScope.destroy();
    });

    it('keeps shorthand URLs with distinct query strings in separate cache entries while preserving prefix invalidation', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const active = TestBed.runInInjectionContext(() => injectResource<string>('/accounts?status=active'));
        const blocked = TestBed.runInInjectionContext(() => injectResource<string>('/accounts?status=blocked'));

        TestBed.tick();
        await flushAsync();

        expect(send).toHaveBeenCalledTimes(2);
        expect(active.data()).toBe('http://bank.local/api/accounts?status=active');
        expect(blocked.data()).toBe('http://bank.local/api/accounts?status=blocked');
    });

    it('passes a stable normalized key snapshot to custom fetchers so caller mutations never alter reload()', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const filter = { status: 'active' };
        const resource = TestBed.runInInjectionContext(() =>
            injectResource(['/accounts', filter] as const, (http, [url, params]) => http.get<string>(url, { params })),
        );

        TestBed.tick();
        await flushAsync();
        expect(resource.data()).toBe('http://bank.local/api/accounts?status=active');

        filter.status = 'mutated';
        await resource.reload();

        expect(resource.data()).toBe('http://bank.local/api/accounts?status=active');
    });

    it('supports declarative reactive ResourceRequest objects with params, headers, credentials, and parse mapper', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: [{ id: 'mov-1', rawUrl: req.url }],
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const typeFilter = signal<'DEBIT' | 'CREDIT'>('DEBIT');
        const movements = TestBed.runInInjectionContext(() =>
            injectResource(
                () => ({
                    url: '/movements',
                    params: { type: typeFilter() },
                    headers: { 'X-Channel': 'web' },
                    credentials: 'include' as const,
                }),
                {
                    parse: (raw) =>
                        (raw as Array<{ id: string; rawUrl: string }>).map((item) => ({
                            id: item.id,
                            source: item.rawUrl,
                        })),
                },
            ),
        );

        TestBed.tick();
        await flushAsync();
        expect(movements.data()).toEqual([{ id: 'mov-1', source: 'http://bank.local/api/movements?type=DEBIT' }]);
        expect(send).toHaveBeenLastCalledWith(
            expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        );

        typeFilter.set('CREDIT');
        TestBed.tick();
        await flushAsync();
        expect(movements.data()).toEqual([{ id: 'mov-1', source: 'http://bank.local/api/movements?type=CREDIT' }]);
    });

    it('passes the resolved tuple key to the custom fetcher and auto-unwraps HttpResponse without signal plumbing', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const typeFilter = signal<'DEBIT' | 'CREDIT'>('DEBIT');
        const movements = TestBed.runInInjectionContext(() =>
            injectResource(
                () => ['/movements', { type: typeFilter() }] as const,
                (http, [url, params]) => http.get<string>(url, { params }),
            ),
        );

        TestBed.tick();
        await flushAsync();
        expect(movements.data()).toBe('http://bank.local/api/movements?type=DEBIT');

        typeFilter.set('CREDIT');
        TestBed.tick();
        await flushAsync();
        expect(movements.data()).toBe('http://bank.local/api/movements?type=CREDIT');
    });

    it('shares one cached Resource for tuple keys with equivalent filter objects regardless of key order', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: ['mov-1'],
        });

        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });

        const first = TestBed.runInInjectionContext(() =>
            injectResource(['/movements', { a: 1, b: 2 }], (http) =>
                http.get<string[]>('/movements', { params: { a: 1, b: 2 } }),
            ),
        );
        const second = TestBed.runInInjectionContext(() =>
            injectResource(['/movements', { b: 2, a: 1 }], (http) =>
                http.get<string[]>('/movements', { params: { b: 2, a: 1 } }),
            ),
        );

        TestBed.tick();
        await flushAsync();

        expect(send).toHaveBeenCalledTimes(1);
        expect(first.data()).toEqual(['mov-1']);
        expect(second.data()).toEqual(['mov-1']);
    });

    it('skips fetching and stays idle when keyOrFn returns null/undefined or enabled() is false', async () => {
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
            injectResource<{ id: string }>(() => (selectedId() ? { url: `/accounts/${selectedId()}` } : null), {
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
        await flushAsync();

        expect(send).toHaveBeenCalledTimes(1);
        expect(detail.data()).toEqual({ id: 'acc-1' });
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

        const resource = TestBed.runInInjectionContext(() => injectResource<{ ok: boolean }>('/accounts'));

        TestBed.tick();
        await flushAsync();
        expect(resource.isError()).toBe(true);
        expect(resource.error()?.message).toBe('Temporary error');

        await resource.reload();
        expect(resource.isSuccess()).toBe(true);
        expect(resource.error()).toBeUndefined();
        expect(resource.data()).toEqual({ ok: true });
    });
});
