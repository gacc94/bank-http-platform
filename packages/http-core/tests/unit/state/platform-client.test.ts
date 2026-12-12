import { describe, expect, it, vi } from 'vitest';

import {
    createApiClient,
    createPlatformClient,
    isPlatformClient,
    type HttpTransport,
    type MutationCallbackPhase,
    type NormalizedRequest,
    type RawResponse,
} from '../../../src/index';

const dummyTransport: HttpTransport = {
    send: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        data: [],
    }),
};

const toAccountCard = (raw: unknown) => {
    const dto = raw as { id: string; alias: string };
    return { id: dto.id, title: dto.alias };
};

const toAccountDetail = (raw: unknown) => {
    const dto = raw as { id: string; balance: number; iban: string };
    return { id: dto.id, balance: dto.balance, iban: dto.iban };
};

describe('createPlatformClient & isPlatformClient', () => {
    it('creates a branded PlatformClient from declarative config', () => {
        const client = createPlatformClient({ transport: dummyTransport });

        const recognized = isPlatformClient(client);

        expect(recognized).toBe(true);
    });

    it('wraps an existing ApiClient without replacing its http reference', () => {
        const api = createApiClient({ transport: dummyTransport });

        const client = createPlatformClient(api);

        expect({ isPlatform: isPlatformClient(client), sameApi: client.http === api }).toEqual({
            isPlatform: true,
            sameApi: true,
        });
    });

    it('recognizes symbol-branded PlatformClient instances across module realms', () => {
        const crossRealm = { [Symbol.for('@bank-http/core.platform-client')]: true };

        const recognized = isPlatformClient(crossRealm);

        expect(recognized).toBe(true);
    });

    it.each<unknown>([{ baseUrl: 'http://localhost' }, null])('rejects non-PlatformClient value %j', (candidate) => {
        const recognized = isPlatformClient(candidate);

        expect(recognized).toBe(false);
    });
});

describe('PlatformClient resource cache & invalidation', () => {
    it('returns the same Resource instance for equivalent normalized keys', () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const first = client.resource(['/movements', { page: 1, type: 'DEBIT' }], async () => []);

        const second = client.resource(['movements/', { type: 'DEBIT', page: 1 }], async () => []);

        expect(second).toBe(first);
    });

    it('refetches all observed resources matching the invalidated prefix', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let listCalls = 0;
        let detailCalls = 0;
        const list = client.resource('/movements', async () => ++listCalls);
        const detail = client.resource('/movements/42', async () => ++detailCalls);
        const unsubList = list.subscribe(() => {});
        const unsubDetail = detail.subscribe(() => {});
        await Promise.all([list.fetch(), detail.fetch()]);

        await client.invalidate('/movements');
        unsubList();
        unsubDetail();

        expect({ listCalls, detailCalls }).toEqual({ listCalls: 2, detailCalls: 2 });
    });

    it('evicts inactive cached resources on invalidate() without refetching them', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const fetcher = vi.fn<() => Promise<string>>().mockResolvedValue('cached');
        const inactive = client.resource('/movements/99', fetcher);
        await inactive.fetch();

        await client.invalidate('/movements');
        const nextInstance = client.resource('/movements/99', fetcher);

        expect({
            fetchCalls: fetcher.mock.calls.length,
            evicted: nextInstance !== inactive,
        }).toEqual({
            fetchCalls: 1,
            evicted: true,
        });
    });

    it('invalidates configured prefixes automatically after a mutation succeeds', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let count = 0;
        const list = client.resource('/movements', async () => ++count);
        const unsub = list.subscribe(() => {});
        await list.fetch();
        const createMovement = client.mutation({
            mutationFn: async () => 'created',
            invalidates: ['/movements'],
        });

        await createMovement.mutateAsync(undefined);
        unsub();

        expect({ count, data: list.getSnapshot().data }).toEqual({ count: 2, data: 2 });
    });

    it('cancels an in-flight pre-mutation GET and fetches fresh post-mutation state on invalidate()', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let firstSignal: AbortSignal | undefined;
        let resolveStaleGet: ((value: string[]) => void) | undefined;
        let callCount = 0;
        const movements = client.resource<string[]>('/movements', (_http, _key, signal) => {
            callCount += 1;
            if (callCount === 1) {
                firstSignal = signal;
                return new Promise<string[]>((resolve) => {
                    resolveStaleGet = resolve;
                });
            }
            return Promise.resolve(['mov-1', 'mov-new']);
        });
        const unsubscribe = movements.subscribe(() => {});

        const slowPreMutationGet = movements.fetch();
        const invalidationPromise = client.invalidate('/movements');
        resolveStaleGet?.(['mov-1']);
        await Promise.all([slowPreMutationGet, invalidationPromise]);
        unsubscribe();

        expect({
            firstAborted: firstSignal?.aborted,
            callCount,
            data: movements.getSnapshot().data,
        }).toEqual({
            firstAborted: true,
            callCount: 2,
            data: ['mov-1', 'mov-new'],
        });
    });

    it('keeps tuple invalidation reliable even if the caller mutates the filter object later', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let calls = 0;
        const filter = { page: 1, nested: { type: 'DEBIT' } };
        const resource = client.resource(['/movements', filter], async () => ++calls);
        const unsubscribe = resource.subscribe(() => {});
        await resource.fetch();
        filter.page = 99;
        filter.nested.type = 'CREDIT';

        await client.invalidate(['/movements', { page: 1, nested: { type: 'DEBIT' } }]);
        unsubscribe();

        expect({ calls, data: resource.getSnapshot().data }).toEqual({ calls: 2, data: 2 });
    });

    it('forwards onCallbackError from PlatformClient.mutation options when post-success callbacks throw', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const callbackFailure = new Error('toast render failed');
        const onCallbackError = vi.fn<(error: unknown, phase: MutationCallbackPhase, vars: string) => void>();
        const mutation = client.mutation<string, string>({
            mutationFn: async () => 'created',
            onSuccess: () => {
                throw callbackFailure;
            },
            onCallbackError,
        });

        const result = await mutation.mutateAsync('mov-1');

        expect({
            result,
            callbackErrorCalls: onCallbackError.mock.calls,
        }).toEqual({
            result: 'created',
            callbackErrorCalls: [[callbackFailure, 'onSuccess', 'mov-1']],
        });
    });

    it('cancels active resources and purges the entire cache on clear() (logout hygiene)', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const accounts = client.resource('/accounts', async () => ['acc-1']);
        await accounts.fetch();

        client.clear();
        const freshInstance = client.resource('/accounts', async () => ['acc-2']);

        expect({
            previousSnapshot: accounts.getSnapshot(),
            replacedCacheEntry: freshInstance !== accounts,
        }).toEqual({
            previousSnapshot: { status: 'idle', data: undefined, error: undefined, isFetching: false },
            replacedCacheEntry: true,
        });
    });

    it('resets observed resources on clear() without orphaning them from subsequent invalidations', async () => {
        let calls = 0;
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: async () => ({
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [`acc-${++calls}`],
                }),
            },
        });
        const accounts = client.resource<string[]>('/accounts');
        const unsubscribe = accounts.subscribe(() => {});
        await accounts.fetch();

        client.clear();
        const statusAfterClear = accounts.getSnapshot().status;
        const sameAfterClear = client.resource<string[]>('/accounts') === accounts;
        await client.invalidate('/accounts');
        unsubscribe();

        expect({
            statusAfterClear,
            sameAfterClear,
            dataAfterInvalidate: accounts.getSnapshot().data,
        }).toEqual({
            statusAfterClear: 'idle',
            sameAfterClear: true,
            dataAfterInvalidate: ['acc-2'],
        });
    });

    it('keeps shorthand URL resources with distinct query strings in separate cache entries and invalidates both by prefix', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const active = client.resource<string>('/accounts?status=active');
        const blocked = client.resource<string>('/accounts?status=blocked');
        const unsubActive = active.subscribe(() => {});
        const unsubBlocked = blocked.subscribe(() => {});

        await Promise.all([active.fetch(), blocked.fetch()]);
        const callsAfterInitialFetch = send.mock.calls.length;
        await client.invalidate('/accounts');
        unsubActive();
        unsubBlocked();

        expect({
            activeData: active.getSnapshot().data,
            blockedData: blocked.getSnapshot().data,
            callsAfterInitialFetch,
            callsAfterInvalidation: send.mock.calls.length,
        }).toEqual({
            activeData: 'http://bank.local/api/accounts?status=active',
            blockedData: 'http://bank.local/api/accounts?status=blocked',
            callsAfterInitialFetch: 2,
            callsAfterInvalidation: 4,
        });
    });

    it('passes an isolated key snapshot to custom fetchers so caller mutations never corrupt refetch or invalidation', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const filter = { status: 'active' };
        const resource = client.resource(['/accounts', filter] as const, (http, [url, params]) =>
            http.get<string>(url, { params }),
        );
        const unsub = resource.subscribe(() => {});
        await resource.fetch();
        filter.status = 'mutated';

        await resource.refetch();
        const dataAfterRefetch = resource.getSnapshot().data;
        await client.invalidate(['/accounts', { status: 'active' }]);
        unsub();

        expect({ dataAfterRefetch, totalRequests: send.mock.calls.length }).toEqual({
            dataAfterRefetch: 'http://bank.local/api/accounts?status=active',
            totalRequests: 3,
        });
    });

    it.each<[string, () => unknown]>([
        ['empty shorthand URL', () => createPlatformClient({ transport: dummyTransport }).resource('   ')],
        [
            'tuple key missing a fetcher',
            () => createPlatformClient({ transport: dummyTransport }).resource(['/accounts'] as unknown as string),
        ],
    ])('rejects %s with TypeError', (_label, act) => {
        expect(act).toThrow(TypeError);
    });

    it('supports declarative ResourceRequest with params, headers, credentials, and parse mapper', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: [{ id: 'acc-1', saldo: '250.5' }],
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const accounts = client.resource(
            {
                url: '/accounts',
                params: { status: 'active' },
                headers: { 'X-Channel': 'web' },
                credentials: 'include',
            },
            {
                parse: (raw) =>
                    (raw as Array<{ id: string; saldo: string }>).map((item) => ({
                        id: item.id,
                        balance: Number(item.saldo),
                    })),
            },
        );

        await accounts.fetch();

        expect({
            data: accounts.getSnapshot().data,
            request: send.mock.calls[0]?.[0],
        }).toEqual({
            data: [{ id: 'acc-1', balance: 250.5 }],
            request: expect.objectContaining({
                url: 'http://bank.local/api/accounts?status=active',
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        });
    });

    it('normalizes parse mapper failures into PARSE_ERROR preserving status and correlationId', async () => {
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            correlationIdFactory: () => 'corr-parse-1',
            transport: {
                send: async () => ({
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: { unexpected: true },
                }),
            },
        });
        const parseCause = new Error('Invalid account schema');
        const resource = client.resource('/accounts', {
            parse: () => {
                throw parseCause;
            },
        });

        await resource.fetch();

        expect(resource.getSnapshot()).toMatchObject({
            status: 'error',
            error: expect.objectContaining({
                code: 'PARSE_ERROR',
                status: 200,
                outcome: 'succeeded',
                correlationId: 'corr-parse-1',
                message: 'Invalid response format',
                retryable: false,
                cause: parseCause,
            }),
        });
    });

    it('binds AbortSignal automatically to http inside custom fetchers without manual forwarding', () => {
        let capturedSignal: AbortSignal | undefined;
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: (req) => {
                    capturedSignal = req.signal;
                    return new Promise<RawResponse>(() => {});
                },
            },
        });
        const resource = client.resource('/accounts', (http) => http.get<string[]>('/accounts'));

        void resource.fetch();
        const abortedBeforeCancel = capturedSignal?.aborted;
        resource.cancel();
        const abortedAfterCancel = capturedSignal?.aborted;

        expect({ abortedBeforeCancel, abortedAfterCancel }).toEqual({
            abortedBeforeCancel: false,
            abortedAfterCancel: true,
        });
    });

    it('supports declarative request builder with POST default and parse mapper on PlatformClient.mutation()', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 201,
            ok: true,
            headers: new Headers(),
            data: { id: 'mov-9', body: req.body },
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const declarative = client.mutation({
            request: (amount: number) => ({ url: '/movements', body: { amount } }),
            parse: (raw) => (raw as { id: string }).id,
        });

        const result = await declarative.mutateAsync(150);

        expect({ result, request: send.mock.calls[0]?.[0] }).toEqual({
            result: 'mov-9',
            request: expect.objectContaining({ method: 'POST', body: { amount: 150 } }),
        });
    });

    it('auto-unwraps HttpResponse returned by mutationFn on PlatformClient.mutation()', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'mov-9' },
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const unwrappedFn = client.mutation({
            mutationFn: (id: string, http) => http.delete<{ id: string }>(`/movements/${id}`),
        });

        const result = await unwrappedFn.mutateAsync('mov-9');

        expect({ result, request: send.mock.calls[0]?.[0] }).toEqual({
            result: { id: 'mov-9' },
            request: expect.objectContaining({ method: 'DELETE' }),
        });
    });

    it('shares one raw network fetch across consumers using distinct parse mappers without overwriting each other', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'acc-1', alias: 'Cuenta Sueldo', balance: 4500, iban: 'PE-001' },
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const cardResource = client.resource('/accounts/acc-1', { parse: toAccountCard });
        const detailResource = client.resource('/accounts/acc-1', { parse: toAccountDetail });

        await Promise.all([cardResource.fetch(), detailResource.fetch()]);

        expect({
            networkCalls: send.mock.calls.length,
            cardData: cardResource.getSnapshot().data,
            detailData: detailResource.getSnapshot().data,
        }).toEqual({
            networkCalls: 1,
            cardData: { id: 'acc-1', title: 'Cuenta Sueldo' },
            detailData: { id: 'acc-1', balance: 4500, iban: 'PE-001' },
        });
    });

    it('garbage-collects unobserved cached resources automatically after gcTimeMs', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: ['acc-1'],
        }));
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            cacheGcTimeMs: 25,
            transport: { send },
        });
        const first = client.resource<string[]>('/accounts');
        const unsubscribe = first.subscribe(() => {});
        await first.fetch();

        unsubscribe();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const afterGc = client.resource<string[]>('/accounts');

        expect({
            previousStatus: first.getSnapshot().status,
            evictedFromCache: afterGc !== first,
        }).toEqual({
            previousStatus: 'idle',
            evictedFromCache: true,
        });
    });

    it('cancels pending cache garbage collection when a new observer subscribes before gcTimeMs elapses', async () => {
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            cacheGcTimeMs: 40,
            transport: dummyTransport,
        });
        const first = client.resource<unknown[]>('/accounts');
        const unsubFirst = first.subscribe(() => {});
        await first.fetch();

        unsubFirst();
        const unsubSecond = first.subscribe(() => {});
        await new Promise((resolve) => setTimeout(resolve, 60));
        const stillCached = client.resource<unknown[]>('/accounts');
        unsubSecond();

        expect({
            sameInstance: stillCached === first,
            status: first.getSnapshot().status,
        }).toEqual({
            sameInstance: true,
            status: 'success',
        });
    });

    it('still invalidates observed cached resources when mutation.reset() is called mid-flight', async () => {
        const movements = [{ id: 'mov-1' }];
        let resolvePost: ((res: RawResponse) => void) | undefined;
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: {
                send: (req) => {
                    if (req.method === 'POST') {
                        return new Promise<RawResponse>((resolve) => {
                            resolvePost = resolve;
                        });
                    }
                    return Promise.resolve({
                        status: 200,
                        ok: true,
                        headers: new Headers(),
                        data: [...movements],
                    });
                },
            },
        });
        const list = client.resource<Array<{ id: string }>>('/movements');
        const unsub = list.subscribe(() => {});
        await list.fetch();
        const createMovement = client.mutation({
            request: (id: string) => ({ url: '/movements', method: 'POST' as const, body: { id } }),
            invalidates: ['/movements'],
        });

        const pending = createMovement.mutateAsync('mov-2');
        createMovement.reset();
        movements.push({ id: 'mov-2' });
        resolvePost?.({ status: 201, ok: true, headers: new Headers(), data: { id: 'mov-2' } });
        await pending;
        unsub();

        expect({
            mutationStatus: createMovement.getSnapshot().status,
            listLength: list.getSnapshot().data?.length,
        }).toEqual({
            mutationStatus: 'idle',
            listLength: 2,
        });
    });

    it('returns a referentially stable snapshot on declarative parsed views without re-running parse when unchanged', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { id: 'acc-1', alias: 'Cuenta Sueldo', balance: 4500, iban: 'PE-001' },
        }));
        const parse = vi.fn<(raw: unknown) => { id: string; title: string }>(toAccountCard);
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const resource = client.resource('/accounts/acc-1', { parse });
        const { getSnapshot } = resource;

        const idleFirst = getSnapshot();
        const idleSecond = getSnapshot();
        await resource.fetch();
        const loadedFirst = getSnapshot();
        const loadedSecond = getSnapshot();

        expect({
            idleStable: Object.is(idleFirst, idleSecond),
            loadedStable: Object.is(loadedFirst, loadedSecond),
            frozen: Object.isFrozen(loadedFirst),
            parseCalls: parse.mock.calls.length,
        }).toEqual({
            idleStable: true,
            loadedStable: true,
            frozen: true,
            parseCalls: 1,
        });
    });

    it('forwards throwing observer errors from loading, resources, and mutations to onListenerError', async () => {
        const reported: unknown[] = [];
        const loadingErr = new Error('loading listener failed');
        const resourceErr = new Error('resource listener failed');
        const mutationErr = new Error('mutation listener failed');
        const client = createPlatformClient(
            { baseUrl: 'http://bank.local/api', transport: dummyTransport },
            { onListenerError: (error) => reported.push(error) },
        );
        const resource = client.resource<unknown[]>('/accounts');
        const mutation = client.mutation({
            request: () => ({ url: '/movements', method: 'POST' }),
        });
        let loadingThrew = false;
        let resourceThrew = false;
        let mutationThrew = false;
        client.http.loading.subscribe(() => {
            if (!loadingThrew) {
                loadingThrew = true;
                throw loadingErr;
            }
        });
        resource.subscribe(() => {
            if (!resourceThrew) {
                resourceThrew = true;
                throw resourceErr;
            }
        });
        mutation.subscribe(() => {
            if (!mutationThrew) {
                mutationThrew = true;
                throw mutationErr;
            }
        });

        await resource.fetch();
        await mutation.mutateAsync(undefined);

        expect(reported).toEqual([resourceErr, loadingErr, mutationErr]);
    });
});
