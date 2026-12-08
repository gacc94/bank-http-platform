import { HttpResponse as MswResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPlatformClient } from '../../src/index.js';

const BASE_URL = 'http://bank.local/api';

interface Movement {
    id: string;
    accountId: string;
    amount: number;
    description: string;
}

let movementsStore: Movement[] = [];

const server = setupServer(
    http.get(`${BASE_URL}/movements`, () => MswResponse.json(movementsStore)),

    http.post(`${BASE_URL}/movements`, async ({ request }) => {
        const body = (await request.json()) as Omit<Movement, 'id'>;
        const created: Movement = {
            id: `mov-${movementsStore.length + 1}`,
            ...body,
        };
        movementsStore = [...movementsStore, created];
        return MswResponse.json(created, { status: 201 });
    }),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
    movementsStore = [
        { id: 'mov-1', accountId: 'acc-1', amount: -120, description: 'Pago servicios' },
    ];
});
afterEach(() => {
    server.resetHandlers();
});
afterAll(() => server.close());

describe('PlatformClient end-to-end workflow integration (MSW)', () => {
    it('refetches active Resource automatically after a POST Mutation invalidates its route', async () => {
        const platform = createPlatformClient({ baseUrl: BASE_URL });
        const movements = platform.resource('/movements', (httpClient, signal) =>
            httpClient.get<Movement[]>('/movements', { signal }).then((res) => res.data),
        );

        const unsubscribe = movements.subscribe(() => {});
        await movements.fetch();
        expect(movements.getSnapshot().data).toHaveLength(1);

        const createMovement = platform.mutation<Omit<Movement, 'id'>, Movement>(
            (httpClient, payload) =>
                httpClient
                    .post<Movement, Omit<Movement, 'id'>>('/movements', payload)
                    .then((res) => res.data),
            { invalidates: ['/movements'] },
        );

        const created = await createMovement.mutateAsync({
            accountId: 'acc-1',
            amount: 350,
            description: 'Abono transferencia',
        });

        expect(created.id).toBe('mov-2');
        expect(movements.getSnapshot().data).toHaveLength(2);
        expect(movements.getSnapshot().data?.[1]?.description).toBe('Abono transferencia');

        unsubscribe();
    });

    it('purges cached movement data on clear() so a new session fetches fresh data', async () => {
        const platform = createPlatformClient({ baseUrl: BASE_URL });
        const movements = platform.resource('/movements', (httpClient, signal) =>
            httpClient.get<Movement[]>('/movements', { signal }).then((res) => res.data),
        );

        await movements.fetch();
        expect(movements.getSnapshot().data).toHaveLength(1);

        platform.clear();

        expect(movements.getSnapshot().status).toBe('idle');
        expect(movements.getSnapshot().data).toBeUndefined();
    });
});
