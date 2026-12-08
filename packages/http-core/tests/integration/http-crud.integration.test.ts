import { HttpResponse as MswResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createApiClient } from '../../src/index.js';

const BASE_URL = 'http://bank.local/api';

interface Account {
    id: string;
    alias: string;
    balance: number;
}

const server = setupServer(
    http.get(`${BASE_URL}/accounts`, ({ request }) =>
        MswResponse.json(
            [
                { id: 'acc-1', alias: 'Cuenta Sueldo', balance: 4500 },
                { id: 'acc-2', alias: 'Ahorros USD', balance: 1200 },
            ],
            {
                headers: {
                    'x-echo-auth': request.headers.get('authorization') ?? '',
                    'x-echo-correlation': request.headers.get('x-correlation-id') ?? '',
                },
            },
        ),
    ),

    http.post(`${BASE_URL}/accounts`, async ({ request }) => {
        const body = (await request.json()) as { alias: string };
        return MswResponse.json({ id: 'acc-3', alias: body.alias, balance: 0 }, { status: 201 });
    }),

    http.put(`${BASE_URL}/accounts/:id`, async ({ params, request }) => {
        const body = (await request.json()) as { alias: string };
        return MswResponse.json({ id: String(params.id), alias: body.alias, balance: 4500 });
    }),

    http.delete(`${BASE_URL}/accounts/:id`, () => new MswResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('ApiClient CRUD & interceptors integration (MSW)', () => {
    it('executes typed GET requests with interceptor headers and X-Correlation-Id', async () => {
        const client = createApiClient({
            baseUrl: BASE_URL,
            correlationIdFactory: () => 'corr-fixed-123',
            interceptors: [
                (req, next) =>
                    next({
                        ...req,
                        headers: { ...req.headers, Authorization: 'Bearer bank-jwt' },
                    }),
            ],
        });

        const res = await client.get<Account[]>('/accounts');

        expect(res.status).toBe(200);
        expect(res.data).toHaveLength(2);
        expect(res.headers.get('x-echo-auth')).toBe('Bearer bank-jwt');
        expect(res.headers.get('x-echo-correlation')).toBe('corr-fixed-123');
    });

    it('executes typed POST requests with JSON serialization', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        const res = await client.post<Account, { alias: string }>('/accounts', {
            alias: 'Cuenta Meta',
        });

        expect(res.status).toBe(201);
        expect(res.data).toEqual({ id: 'acc-3', alias: 'Cuenta Meta', balance: 0 });
    });

    it('executes typed PUT requests updating a resource', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        const res = await client.put<Account, { alias: string }>('/accounts/acc-1', {
            alias: 'Cuenta Principal',
        });

        expect(res.status).toBe(200);
        expect(res.data.alias).toBe('Cuenta Principal');
    });

    it('executes DELETE requests returning null data on HTTP 204 No Content', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });

        const res = await client.delete<null>('/accounts/acc-1');

        expect(res.status).toBe(204);
        expect(res.data).toBeNull();
    });

    it('tracks LoadingManager transitions around real HTTP requests', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });
        const loadingStates: boolean[] = [];

        client.loading.subscribe(() => {
            loadingStates.push(client.loading.getSnapshot().isLoading);
        });

        await client.get<Account[]>('/accounts');

        expect(loadingStates).toEqual([true, false]);
    });

    it('does not toggle LoadingManager when trackLoading is false', async () => {
        const client = createApiClient({ baseUrl: BASE_URL });
        const loadingStates: boolean[] = [];

        client.loading.subscribe(() => {
            loadingStates.push(client.loading.getSnapshot().isLoading);
        });

        await client.get<Account[]>('/accounts', { trackLoading: false });

        expect(loadingStates).toEqual([]);
    });
});
