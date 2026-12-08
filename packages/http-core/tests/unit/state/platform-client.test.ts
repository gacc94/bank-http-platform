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

describe('createPlatformClient & isPlatformClient', () => {
    it('creates a PlatformClient from config or an existing ApiClient', () => {
        const fromConfig = createPlatformClient({ transport: dummyTransport });
        const api = createApiClient({ transport: dummyTransport });
        const fromApi = createPlatformClient(api);

        expect(isPlatformClient(fromConfig)).toBe(true);
        expect(isPlatformClient(fromApi)).toBe(true);
        expect(fromApi.http).toBe(api);
    });

    it('recognizes symbol-branded PlatformClient across module realms and rejects plain objects', () => {
        const crossRealm = { [Symbol.for('@bank/http-core.platform-client')]: true };

        expect(isPlatformClient(crossRealm)).toBe(true);
        expect(isPlatformClient({ baseUrl: 'http://localhost' })).toBe(false);
        expect(isPlatformClient(null)).toBe(false);
    });
});

describe('PlatformClient resource cache & invalidation', () => {
    it('returns the same Resource instance for equivalent normalized keys', () => {
        const client = createPlatformClient({ transport: dummyTransport });

        const first = client.resource(['/movements', { page: 1, type: 'DEBIT' }], async () => []);
        const second = client.resource(['movements/', { type: 'DEBIT', page: 1 }], async () => []);

        expect(second).toBe(first);
    });

    it('refetches observed resources matching the invalidated prefix', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let listCalls = 0;
        let detailCalls = 0;

        const list = client.resource('/movements', async () => {
            listCalls += 1;
            return listCalls;
        });
        const detail = client.resource('/movements/42', async () => {
            detailCalls += 1;
            return detailCalls;
        });

        const unsubList = list.subscribe(() => {});
        const unsubDetail = detail.subscribe(() => {});

        await Promise.all([list.fetch(), detail.fetch()]);
        await client.invalidate('/movements');

        expect(listCalls).toBe(2);
        expect(detailCalls).toBe(2);

        unsubList();
        unsubDetail();
    });

    it('evicts inactive cached resources on invalidate() without refetching them', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const fetcher = vi.fn<() => Promise<string>>().mockResolvedValue('cached');

        const inactive = client.resource('/movements/99', fetcher);
        await inactive.fetch();
        expect(fetcher).toHaveBeenCalledTimes(1);

        await client.invalidate('/movements');

        expect(fetcher).toHaveBeenCalledTimes(1);
        const nextInstance = client.resource('/movements/99', fetcher);
        expect(nextInstance).not.toBe(inactive);
    });

    it('invalidates configured prefixes automatically after a mutation succeeds', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let count = 0;

        const list = client.resource('/movements', async () => {
            count += 1;
            return count;
        });
        const unsub = list.subscribe(() => {});
        await list.fetch();

        const createMovement = client.mutation(async () => 'created', {
            invalidates: ['/movements'],
        });
        await createMovement.mutateAsync(undefined);

        expect(count).toBe(2);
        expect(list.getSnapshot().data).toBe(2);
        unsub();
    });

    it('cancels an in-flight pre-mutation GET and fetches fresh post-mutation state on invalidate()', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let firstSignal: AbortSignal | undefined;
        let resolveStaleGet: ((value: string[]) => void) | undefined;
        let callCount = 0;

        const movements = client.resource<string[]>('/movements', (_http, signal) => {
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

        // A mutation completes while the initial GET is still in-flight and invalidates '/movements'.
        const invalidationPromise = client.invalidate('/movements');

        expect(firstSignal?.aborted).toBe(true);
        resolveStaleGet?.(['mov-1']);

        await Promise.all([slowPreMutationGet, invalidationPromise]);

        expect(callCount).toBe(2);
        expect(movements.getSnapshot().data).toEqual(['mov-1', 'mov-new']);
        unsubscribe();
    });

    it('keeps tuple invalidation reliable even if the caller mutates the filter object later', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        let calls = 0;
        const filter = { page: 1, nested: { type: 'DEBIT' } };

        const resource = client.resource(['/movements', filter], async () => {
            calls += 1;
            return calls;
        });
        const unsubscribe = resource.subscribe(() => {});
        await resource.fetch();

        // Caller mutates the original filter reference after registering the resource.
        filter.page = 99;
        filter.nested.type = 'CREDIT';

        await client.invalidate(['/movements', { page: 1, nested: { type: 'DEBIT' } }]);

        expect(calls).toBe(2);
        expect(resource.getSnapshot().data).toBe(2);
        unsubscribe();
    });

    it('forwards onCallbackError from PlatformClient.mutation options when post-success callbacks throw', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const callbackFailure = new Error('toast render failed');
        const onCallbackError = vi.fn<(error: unknown, phase: MutationCallbackPhase, vars: string) => void>();

        const mutation = client.mutation<string, string>(async () => 'created', {
            onSuccess: () => {
                throw callbackFailure;
            },
            onCallbackError,
        });

        await expect(mutation.mutateAsync('mov-1')).resolves.toBe('created');
        expect(onCallbackError).toHaveBeenCalledWith(callbackFailure, 'onSuccess', 'mov-1');
    });

    it('cancels active resources and purges the entire cache on clear() (logout hygiene)', async () => {
        const client = createPlatformClient({ transport: dummyTransport });
        const accounts = client.resource('/accounts', async () => ['acc-1']);
        await accounts.fetch();

        client.clear();

        expect(accounts.getSnapshot().status).toBe('idle');
        expect(accounts.getSnapshot().data).toBeUndefined();
        expect(client.resource('/accounts', async () => ['acc-2'])).not.toBe(accounts);
    });

    it('supports shorthand URL resources with distinct query strings and prefix invalidation', async () => {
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
        expect(active.getSnapshot().data).toBe('http://bank.local/api/accounts?status=active');
        expect(blocked.getSnapshot().data).toBe('http://bank.local/api/accounts?status=blocked');
        expect(send).toHaveBeenCalledTimes(2);

        await client.invalidate('/accounts');
        expect(send).toHaveBeenCalledTimes(4);

        unsubActive();
        unsubBlocked();
    });

    it('passes an isolated key snapshot to custom fetchers so caller or fetcher mutations never corrupt cache identity', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: req.url,
        }));
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        const filter = { status: 'active' };

        const resource = client.resource(['/accounts', filter] as const, async (http, signal, [url, params]) => {
            const response = await http.get<string>(url, { params, signal });
            return response.data;
        });
        const unsub = resource.subscribe(() => {});

        await resource.fetch();
        expect(resource.getSnapshot().data).toBe('http://bank.local/api/accounts?status=active');

        filter.status = 'mutated';
        await resource.refetch();
        expect(resource.getSnapshot().data).toBe('http://bank.local/api/accounts?status=active');

        await client.invalidate(['/accounts', { status: 'active' }]);
        expect(send).toHaveBeenCalledTimes(3);

        unsub();
    });

    it('rejects empty shorthand URLs or tuple keys missing a fetcher with TypeError', () => {
        const client = createPlatformClient({ transport: dummyTransport });

        expect(() => client.resource('   ')).toThrow(TypeError);
        expect(() => client.resource(['/accounts'] as unknown as string)).toThrow(TypeError);
    });
});
