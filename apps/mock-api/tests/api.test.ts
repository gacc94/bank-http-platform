import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/app';
import { createBankingStore, type Account, type Movement } from '../src/data/store';

let server: Server;
let baseUrl: string;
const store = createBankingStore();

beforeAll(async () => {
    const app = createApp(store);
    await new Promise<void>((resolve) => {
        server = app.listen(0, () => {
            const address = server.address() as AddressInfo;
            baseUrl = `http://127.0.0.1:${address.port}/api`;
            resolve();
        });
    });
});

beforeEach(() => {
    store.reset();
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
});

describe('@bank/mock-api endpoints', () => {
    it('lists accounts with optional status and currency filters', async () => {
        const allRes = await fetch(`${baseUrl}/accounts`);
        const all = (await allRes.json()) as Account[];
        expect(allRes.status).toBe(200);
        expect(all).toHaveLength(4);

        const activeUsdRes = await fetch(`${baseUrl}/accounts?status=ACTIVE&currency=USD`);
        const activeUsd = (await activeUsdRes.json()) as Account[];
        expect(activeUsd).toHaveLength(1);
        expect(activeUsd[0]?.id).toBe('acc-102');
    });

    it('returns account detail or RFC 7807 404 when not found', async () => {
        const okRes = await fetch(`${baseUrl}/accounts/acc-101`, {
            headers: { 'X-Correlation-Id': 'corr-acc-101' },
        });
        const account = (await okRes.json()) as Account;
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get('x-correlation-id')).toBe('corr-acc-101');
        expect(account.cci).toContain('002-191');

        const missingRes = await fetch(`${baseUrl}/accounts/non-existent`);
        expect(missingRes.status).toBe(404);
        expect(await missingRes.json()).toMatchObject({
            status: 404,
            title: 'Account Not Found',
        });
    });

    it('updates an account alias via PUT and validates invalid payloads with 400', async () => {
        const updateRes = await fetch(`${baseUrl}/accounts/acc-101`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alias: 'Sueldo Principal' }),
        });
        const updated = (await updateRes.json()) as Account;
        expect(updateRes.status).toBe(200);
        expect(updated.alias).toBe('Sueldo Principal');

        const badRes = await fetch(`${baseUrl}/accounts/acc-101`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alias: 'A', status: 'INVALID' }),
        });
        expect(badRes.status).toBe(400);
        expect(await badRes.json()).toMatchObject({
            status: 400,
            errors: {
                alias: expect.any(String),
                status: expect.any(String),
            },
        });
    });

    it('creates a movement via POST, updates account balance, and supports DELETE', async () => {
        const createRes = await fetch(`${baseUrl}/movements`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                accountId: 'acc-101',
                type: 'DEBIT',
                amount: 100,
                description: 'Pago supermercado',
            }),
        });
        const created = (await createRes.json()) as Movement;
        expect(createRes.status).toBe(201);
        expect(created).toMatchObject({
            accountId: 'acc-101',
            type: 'DEBIT',
            amount: 100,
            currency: 'PEN',
            description: 'Pago supermercado',
        });

        const accountRes = await fetch(`${baseUrl}/accounts/acc-101`);
        const updatedAccount = (await accountRes.json()) as Account;
        expect(updatedAccount.balance).toBe(8350.75);

        const deleteRes = await fetch(`${baseUrl}/movements/${created.id}`, { method: 'DELETE' });
        expect(deleteRes.status).toBe(204);

        const afterDelete = await fetch(`${baseUrl}/movements/${created.id}`);
        expect(afterDelete.status).toBe(404);
    });

    it('rejects invalid movement payloads with 400 and business rule violations with 422', async () => {
        const badRes = await fetch(`${baseUrl}/movements`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId: '', type: 'OTHER', amount: -5, description: 'x' }),
        });
        expect(badRes.status).toBe(400);
        expect(await badRes.json()).toMatchObject({
            status: 400,
            errors: {
                accountId: expect.any(String),
                type: expect.any(String),
                amount: expect.any(String),
                description: expect.any(String),
            },
        });

        const blockedRes = await fetch(`${baseUrl}/movements`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                accountId: 'acc-104',
                type: 'CREDIT',
                amount: 50,
                description: 'Intento en cuenta bloqueada',
            }),
        });
        expect(blockedRes.status).toBe(422);

        const overdraftRes = await fetch(`${baseUrl}/movements`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                accountId: 'acc-101',
                type: 'DEBIT',
                amount: 999_999,
                description: 'Débito sin saldo',
            }),
        });
        expect(overdraftRes.status).toBe(422);
    });

    it('supports ?fail=<status> and ?delay=<ms> simulation toggles for resilience demos', async () => {
        const startedAt = Date.now();
        const failRes = await fetch(`${baseUrl}/accounts?delay=40&fail=503`, {
            headers: { 'X-Correlation-Id': 'corr-sim-503' },
        });
        const elapsedMs = Date.now() - startedAt;

        expect(elapsedMs).toBeGreaterThanOrEqual(30);
        expect(failRes.status).toBe(503);
        expect(await failRes.json()).toMatchObject({
            status: 503,
            title: 'Service Unavailable',
            correlationId: 'corr-sim-503',
        });
    });
});
