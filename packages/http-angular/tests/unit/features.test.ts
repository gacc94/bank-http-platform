import { InjectionToken, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    createPlatformClient,
    injectApiClient,
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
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

describe('provideHttpPlatform composable features', () => {
    it('executes withHttpInterceptors inside the Angular injection context so inject() works', async () => {
        const AUTH_TOKEN = new InjectionToken<string>('AUTH_TOKEN');
        const transport = okTransport();
        TestBed.configureTestingModule({
            providers: [
                { provide: AUTH_TOKEN, useValue: 'Bearer angular-di-token' },
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpInterceptors([
                        async (req, next) => {
                            const token = inject(AUTH_TOKEN);
                            return next({
                                ...req,
                                headers: { ...req.headers, Authorization: token },
                            });
                        },
                    ]),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.get('/accounts');

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer angular-di-token' }),
            }),
        );
    });

    it('registers and automatically ejects withHttpInterceptors on a pre-constructed PlatformClient', async () => {
        const send = vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
            status: 200,
            ok: true,
            headers: new Headers(),
            data: { ok: true },
        });
        const sharedClient = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: { send } });
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    sharedClient,
                    withHttpInterceptors([
                        (req, next) => next({ ...req, headers: { ...req.headers, 'X-Scoped': 'active' } }),
                    ]),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.get('/accounts');
        TestBed.resetTestingModule();
        await sharedClient.http.get('/accounts');

        expect({
            whileScoped: send.mock.calls[0]?.[0]?.headers['X-Scoped'],
            afterDestroy: send.mock.calls[1]?.[0]?.headers['X-Scoped'],
        }).toEqual({
            whileScoped: 'active',
            afterDestroy: undefined,
        });
    });

    it('forwards base headers and credentials from HttpClientConfig cleanly', async () => {
        const transport = okTransport();
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform({
                    baseUrl: 'http://bank.local/api',
                    headers: { 'X-Channel': 'web' },
                    credentials: 'include',
                    transport,
                }),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.get('/accounts');

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'X-Channel': 'web' }),
            }),
        );
    });

    it('applies withHttpRetry policy to transient GET failures', async () => {
        let attempts = 0;
        const transport: HttpTransport = {
            send: async () => {
                attempts += 1;
                if (attempts === 1) {
                    return { status: 503, ok: false, headers: new Headers(), data: { message: 'Unavailable' } };
                }
                return { status: 200, ok: true, headers: new Headers(), data: { recovered: true } };
            },
        };
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpRetry({ maxAttempts: 1, baseDelayMs: 0 }),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const res = await api.get<{ recovered: boolean }>('/accounts');

        expect({ attempts, data: res.data }).toEqual({
            attempts: 2,
            data: { recovered: true },
        });
    });

    it('composes multiple withHttpErrorMapper features with Angular DI support', async () => {
        const PREFIX_TOKEN = new InjectionToken<string>('PREFIX_TOKEN');
        const transport: HttpTransport = {
            send: async () => ({
                status: 500,
                ok: false,
                headers: new Headers(),
                data: { message: 'Internal failure' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: PREFIX_TOKEN, useValue: '[BCP]' },
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpErrorMapper((err) => err.with({ message: `${inject(PREFIX_TOKEN)} ${err.message}` })),
                    withHttpErrorMapper((err) => err.with({ message: `${err.message} (mapped)` })),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const promise = api.get('/accounts');

        await expect(promise).rejects.toMatchObject({
            message: '[BCP] Internal failure (mapped)',
        });
    });

    it('executes multiple withHttpErrorHandler hooks inside DI context and isolates throwing handlers', async () => {
        const LOGGER_TOKEN = new InjectionToken<(msg: string) => void>('LOGGER_TOKEN');
        const logged: string[] = [];
        const transport: HttpTransport = {
            send: async () => ({
                status: 401,
                ok: false,
                headers: new Headers(),
                data: { message: 'Session expired' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: LOGGER_TOKEN, useValue: (msg: string) => logged.push(msg) },
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpErrorHandler(() => {
                        throw new Error('first broken handler');
                    }),
                    withHttpErrorHandler((error) => {
                        const log = inject(LOGGER_TOKEN);
                        log(`${error.status}:${error.message}`);
                    }),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const error = await api.get('/accounts').catch((err: unknown) => err);

        expect({ error, logged }).toEqual({
            error: expect.objectContaining({ status: 401 }),
            logged: ['401:Session expired'],
        });
    });
});
