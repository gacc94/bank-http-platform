import { InjectionToken, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    createPlatformClient,
    injectApiClient,
    injectPlatformClient,
    isPlatformClient,
    provideHttpPlatform,
    withHttpRetry,
    type HttpTransport,
    type NormalizedRequest,
    type RawResponse,
} from '../../src/index';

const okTransport = (data: unknown = { ok: true }): HttpTransport => ({
    send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers(),
        data,
    }),
});

describe('provideHttpPlatform & DI tokens', () => {
    it('provides a scoped PlatformClient and its bound ApiClient from declarative config', async () => {
        const transport = okTransport({ balance: 1500 });
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const client = TestBed.runInInjectionContext(() => injectPlatformClient());
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const response = await api.get<{ balance: number }>('/accounts/1');

        expect({
            isPlatform: isPlatformClient(client),
            sameHttp: api === client.http,
            data: response.data,
        }).toEqual({
            isPlatform: true,
            sameHttp: true,
            data: { balance: 1500 },
        });
    });

    it('supports injecting Angular tokens inside a factory passed to provideHttpPlatform', async () => {
        const API_BASE_URL = new InjectionToken<string>('API_BASE_URL');
        const transport = okTransport(['acc-1']);
        TestBed.configureTestingModule({
            providers: [
                { provide: API_BASE_URL, useValue: 'http://bff.bank.local/v1' },
                provideHttpPlatform(() => ({
                    baseUrl: inject(API_BASE_URL),
                    transport,
                })),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.get('/accounts');

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'http://bff.bank.local/v1/accounts' }),
        );
    });

    it('accepts a pre-constructed PlatformClient instance without clearing it on injector destroy', () => {
        const externalClient = createPlatformClient({ transport: okTransport(['acc-1']) });
        const clearSpy = vi.spyOn(externalClient, 'clear');
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform(externalClient)],
        });

        const injected = TestBed.runInInjectionContext(() => injectPlatformClient());
        TestBed.resetTestingModule();

        expect({
            sameInstance: injected === externalClient,
            clearCalls: clearSpy.mock.calls.length,
        }).toEqual({
            sameInstance: true,
            clearCalls: 0,
        });
    });

    it('clears an internally created PlatformClient when the EnvironmentInjector is destroyed', () => {
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ transport: okTransport(['acc-1']) })],
        });
        const client = TestBed.runInInjectionContext(() => injectPlatformClient());
        const clearSpy = vi.spyOn(client, 'clear');

        TestBed.resetTestingModule();

        expect(clearSpy).toHaveBeenCalledTimes(1);
    });

    it('throws a clear error when config-only features are combined with a pre-constructed PlatformClient', () => {
        const externalClient = createPlatformClient({ transport: okTransport() });
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform(externalClient, withHttpRetry({ maxAttempts: 2 }))],
        });

        const act = () => TestBed.runInInjectionContext(() => injectPlatformClient());

        expect(act).toThrow('cannot be applied to a pre-constructed PlatformClient');
    });

    it('throws a descriptive error when injectPlatformClient is called without provideHttpPlatform', () => {
        TestBed.configureTestingModule({});

        const act = () => TestBed.runInInjectionContext(() => injectPlatformClient());

        expect(act).toThrow('Add provideHttpPlatform(...) to your application providers');
    });

    it('allows using injectApiClient() standalone for all REST verbs without touching the resource cache', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>(async (req) => ({
            status: req.method === 'DELETE' ? 204 : 200,
            ok: true,
            headers: new Headers(),
            data: req.method === 'DELETE' ? null : { method: req.method },
        }));
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport: { send } })],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const [getRes, postRes, putRes, delRes] = await Promise.all([
            api.get<{ method: string }>('/accounts'),
            api.post<{ method: string }>('/movements', { amount: 100 }),
            api.put<{ method: string }>('/accounts/1', { alias: 'Ahorros' }),
            api.delete('/movements/1'),
        ]);

        expect({
            get: getRes.data.method,
            post: postRes.data.method,
            put: putRes.data.method,
            delStatus: delRes.status,
        }).toEqual({
            get: 'GET',
            post: 'POST',
            put: 'PUT',
            delStatus: 204,
        });
    });

    it('enforces injection context when injectPlatformClient is called outside DI without an explicit injector', () => {
        const act = () => injectPlatformClient();

        expect(act).toThrow(/NG0203|injection context/i);
    });
});
