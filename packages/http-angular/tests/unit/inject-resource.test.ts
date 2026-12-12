import {
    createEnvironmentInjector,
    EnvironmentInjector,
    PendingTasks,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
    HttpError,
    injectMutation,
    injectResource,
    provideHttpPlatform,
    type HttpMutationRef,
    type HttpResourceRef,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
    type StandardSchemaV1,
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

        expect({
            status: accounts.status(),
            isSuccess: accounts.isSuccess(),
            isLoading: accounts.isLoading(),
            data: accounts.data(),
        }).toEqual({
            status: 'success',
            isSuccess: true,
            isLoading: false,
            data: [{ id: 'acc-1', alias: 'Cuenta Sueldo' }],
        });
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
        const loadingInitially = detail.isLoading();
        accountId.set('acc-2');
        TestBed.tick();
        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: { id: 'acc-2' } });
        await flushAsync();

        expect({
            loadingInitially,
            dispatchedCount: capturedSignals.length,
            firstAborted: capturedSignals[0]?.aborted,
            status: detail.status(),
            data: detail.data(),
        }).toEqual({
            loadingInitially: true,
            dispatchedCount: 2,
            firstAborted: true,
            status: 'success',
            data: { id: 'acc-2' },
        });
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
        const abortedAfterFirstDestroy = capturedSignal?.aborted;
        resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        await flushAsync();
        secondScope.destroy();

        expect({ abortedAfterFirstDestroy, secondData: secondAccounts.data() }).toEqual({
            abortedAfterFirstDestroy: false,
            secondData: ['acc-1'],
        });
    });

    it('keeps shorthand URLs with distinct query strings in separate cache entries', async () => {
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

        expect({
            calls: send.mock.calls.length,
            activeData: active.data(),
            blockedData: blocked.data(),
        }).toEqual({
            calls: 2,
            activeData: 'http://bank.local/api/accounts?status=active',
            blockedData: 'http://bank.local/api/accounts?status=blocked',
        });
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
        const debitData = movements.data();
        const firstRequest = send.mock.calls[0]?.[0];
        typeFilter.set('CREDIT');
        TestBed.tick();
        await flushAsync();
        const creditData = movements.data();

        expect({ debitData, creditData, firstRequest }).toEqual({
            debitData: [{ id: 'mov-1', source: 'http://bank.local/api/movements?type=DEBIT' }],
            creditData: [{ id: 'mov-1', source: 'http://bank.local/api/movements?type=CREDIT' }],
            firstRequest: expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        });
    });

    it('passes the resolved tuple key to the custom fetcher and auto-unwraps HttpResponse reactively', async () => {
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
        const firstData = movements.data();
        typeFilter.set('CREDIT');
        TestBed.tick();
        await flushAsync();
        const secondData = movements.data();

        expect({ firstData, secondData }).toEqual({
            firstData: 'http://bank.local/api/movements?type=DEBIT',
            secondData: 'http://bank.local/api/movements?type=CREDIT',
        });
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

        expect({
            calls: send.mock.calls.length,
            firstData: first.data(),
            secondData: second.data(),
        }).toEqual({
            calls: 1,
            firstData: ['mov-1'],
            secondData: ['mov-1'],
        });
    });

    it('stays idle without fetching when keyOrFn returns null', () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>();
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });
        const detail = TestBed.runInInjectionContext(() => injectResource<{ id: string }>(() => null));

        TestBed.tick();

        expect({ calls: send.mock.calls.length, status: detail.status() }).toEqual({
            calls: 0,
            status: 'idle',
        });
    });

    it('skips fetching while enabled() is false and fetches once enabled() flips to true', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'acc-1' },
        });
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });
        const enabled = signal(false);
        const detail = TestBed.runInInjectionContext(() =>
            injectResource<{ id: string }>('/accounts/acc-1', { enabled: () => enabled() }),
        );

        TestBed.tick();
        const callsWhileDisabled = send.mock.calls.length;
        enabled.set(true);
        TestBed.tick();
        await flushAsync();

        expect({
            callsWhileDisabled,
            callsAfterEnabled: send.mock.calls.length,
            data: detail.data(),
        }).toEqual({
            callsWhileDisabled: 0,
            callsAfterEnabled: 1,
            data: { id: 'acc-1' },
        });
    });

    it('surfaces normalized HttpError in error() Signal when the request fails', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 500,
                ok: false,
                headers: new Headers(),
                data: { message: 'Temporary error' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const resource = TestBed.runInInjectionContext(() => injectResource<{ ok: boolean }>('/accounts'));

        TestBed.tick();
        await flushAsync();

        expect({
            isError: resource.isError(),
            message: resource.error()?.message,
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
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const resource = TestBed.runInInjectionContext(() => injectResource<{ ok: boolean }>('/accounts'));
        TestBed.tick();
        await flushAsync();

        await resource.reload();

        expect({
            isSuccess: resource.isSuccess(),
            error: resource.error(),
            data: resource.data(),
        }).toEqual({
            isSuccess: true,
            error: undefined,
            data: { ok: true },
        });
    });

    it('does not abort or refetch when an unrelated Signal re-evaluates the request callback to an equivalent key', async () => {
        let resolveFirst: ((res: RawResponse) => void) | undefined;
        const capturedSignals: AbortSignal[] = [];
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>((req) => {
            if (req.signal) {
                capturedSignals.push(req.signal);
            }
            return new Promise<RawResponse>((resolve) => {
                resolveFirst = resolve;
            });
        });
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });
        const typeFilter = signal<'DEBIT' | 'CREDIT'>('DEBIT');
        const unrelatedCounter = signal(0);
        const movements = TestBed.runInInjectionContext(() =>
            injectResource(() => {
                unrelatedCounter();
                return { url: '/movements', params: { type: typeFilter() } };
            }),
        );

        TestBed.tick();
        unrelatedCounter.set(1);
        TestBed.tick();
        await Promise.resolve();
        resolveFirst?.({ status: 200, ok: true, headers: new Headers(), data: ['mov-1'] });
        await flushAsync();

        expect({
            calls: send.mock.calls.length,
            firstAborted: capturedSignals[0]?.aborted,
            data: movements.data(),
        }).toEqual({
            calls: 1,
            firstAborted: false,
            data: ['mov-1'],
        });
    });

    it('reports isLoading() as true on the initial render before effect runs for active resources and false when inactive', () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>();
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });
        const active = TestBed.runInInjectionContext(() => injectResource<string[]>('/accounts'));
        const inactive = TestBed.runInInjectionContext(() => injectResource<string[]>(() => null));

        const initial = {
            activeIsLoading: active.isLoading(),
            inactiveIsLoading: inactive.isLoading(),
        };

        expect(initial).toEqual({
            activeIsLoading: true,
            inactiveIsLoading: false,
        });
    });

    it('tracks active initial fetches with Angular PendingTasks so SSR waits for resolution', async () => {
        let resolveFetch: ((res: RawResponse) => void) | undefined;
        const removeTask = vi.fn<() => void>();
        const addTask = vi.fn<() => () => void>(() => removeTask);
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveFetch = resolve;
                }),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: PendingTasks, useValue: { add: addTask } },
                provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport }),
            ],
        });
        TestBed.runInInjectionContext(() => injectResource<string[]>('/accounts'));

        TestBed.tick();
        const removedWhileInFlight = removeTask.mock.calls.length;
        resolveFetch?.({ status: 200, ok: true, headers: new Headers(), data: ['acc-1'] });
        await flushAsync();

        expect({
            addCalls: addTask.mock.calls.length,
            removedWhileInFlight,
            removedAfterResolve: removeTask.mock.calls.length,
        }).toEqual({
            addCalls: 1,
            removedWhileInFlight: 0,
            removedAfterResolve: 1,
        });
    });

    it('validates and transforms responses via Standard Schema in injectResource and surfaces PARSE_ERROR on failure', async () => {
        const transport: HttpTransport = {
            send: async (req) => ({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: req.url.endsWith('/ok') ? { id: ' acc-7 ', openedAt: '2026-07-01T00:00:00.000Z' } : { id: 999 },
            }),
        };
        const accountSchema: StandardSchemaV1<{ id: string; openedAt: string }, { id: string; openedAt: Date }> = {
            '~standard': {
                version: 1,
                vendor: 'valibot',
                validate: (value) => {
                    const raw = value as { id?: unknown; openedAt?: unknown };
                    if (typeof raw?.id !== 'string' || typeof raw?.openedAt !== 'string') {
                        return { issues: [{ message: 'Invalid account' }] };
                    }
                    return { value: { id: raw.id.trim(), openedAt: new Date(raw.openedAt) } };
                },
            },
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const okResource = TestBed.runInInjectionContext(() =>
            injectResource('/accounts/ok', { parse: accountSchema }),
        );
        const badResource = TestBed.runInInjectionContext(() =>
            injectResource('/accounts/bad', { parse: accountSchema }),
        );

        TestBed.tick();
        await flushAsync();

        expect({
            okId: okResource.data()?.id,
            okIsDate: okResource.data()?.openedAt instanceof Date,
            badCode: badResource.error()?.code,
            badOutcome: badResource.error()?.outcome,
        }).toEqual({
            okId: 'acc-7',
            okIsDate: true,
            badCode: 'PARSE_ERROR',
            badOutcome: 'succeeded',
        });
    });

    it('infers Standard Schema output types ahead of callable ArkType return types in Angular primitives', () => {
        interface ArkErrors {
            readonly summary: string;
        }
        type ArkAccountSchema = ((data: unknown) => { id: string } | ArkErrors) &
            StandardSchemaV1<{ id: string }, { id: string }>;
        const arkSchema = {} as ArkAccountSchema;

        const checkTypes = () => ({
            resource: injectResource('/accounts/1', { parse: arkSchema }),
            mutation: injectMutation(() => ({
                request: (alias: string) => ({ url: '/accounts', method: 'POST', body: { alias } }),
                parse: arkSchema,
            })),
        });

        expectTypeOf<ReturnType<typeof checkTypes>>().toEqualTypeOf<{
            resource: HttpResourceRef<{ id: string }>;
            mutation: HttpMutationRef<string, { id: string }>;
        }>();
    });
});
