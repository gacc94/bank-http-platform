import { InjectionToken, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    createPlatformClient,
    injectApiClient,
    provideHttpPlatform,
    withCredentials,
    withErrorHandler,
    withErrorMapper,
    withHeaders,
    withInterceptors,
    withRetry,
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
    it('executes withInterceptors inside the Angular injection context so inject() works asynchronously', async () => {
        const AUTH_TOKEN = new InjectionToken<string>('AUTH_TOKEN');
        const transport = okTransport();

        TestBed.configureTestingModule({
            providers: [
                { provide: AUTH_TOKEN, useValue: 'Bearer angular-di-token' },
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withInterceptors([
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

    it('registers and automatically ejects withInterceptors on a pre-constructed PlatformClient', async () => {
        const transport = okTransport();
        const sharedClient = createPlatformClient({ baseUrl: 'http://bank.local/api', transport });

        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    sharedClient,
                    withInterceptors([
                        (req, next) => next({ ...req, headers: { ...req.headers, 'X-Scoped': 'active' } }),
                    ]),
                ),
            ],
        });

        const api = TestBed.runInInjectionContext(() => injectApiClient());
        await api.get('/accounts');
        expect(transport.send).toHaveBeenLastCalledWith(
            expect.objectContaining({
                headers: expect.objectContaining({ 'X-Scoped': 'active' }),
            }),
        );

        TestBed.resetTestingModule();
        await sharedClient.http.get('/accounts');
        const lastCall = (transport.send as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as NormalizedRequest;
        expect(lastCall.headers['X-Scoped']).toBeUndefined();
    });

    it('merges headers case-insensitively with withHeaders and applies withCredentials', async () => {
        const transport = okTransport();

        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', headers: { 'X-Channel': 'legacy' }, transport },
                    withHeaders({ 'x-channel': 'web', 'X-App': 'accounts' }),
                    withCredentials('include'),
                ),
            ],
        });

        const api = TestBed.runInInjectionContext(() => injectApiClient());
        await api.get('/accounts');

        expect(transport.send).toHaveBeenCalledWith(
            expect.objectContaining({
                credentials: 'include',
                headers: expect.objectContaining({ 'x-channel': 'web', 'X-App': 'accounts' }),
            }),
        );
    });

    it('applies withRetry policy to transient GET failures', async () => {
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
                    withRetry({ maxAttempts: 1, baseDelayMs: 0 }),
                ),
            ],
        });

        const api = TestBed.runInInjectionContext(() => injectApiClient());
        const res = await api.get<{ recovered: boolean }>('/accounts');

        expect(attempts).toBe(2);
        expect(res.data).toEqual({ recovered: true });
    });

    it('composes multiple withErrorMapper features with Angular DI support', async () => {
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
                    withErrorMapper(
                        (err) =>
                            new HttpError({
                                code: err.code,
                                status: err.status,
                                message: `${inject(PREFIX_TOKEN)} ${err.message}`,
                                correlationId: err.correlationId,
                            }),
                    ),
                    withErrorMapper(
                        (err) =>
                            new HttpError({
                                code: err.code,
                                status: err.status,
                                message: `${err.message} (mapped)`,
                                correlationId: err.correlationId,
                            }),
                    ),
                ),
            ],
        });

        const api = TestBed.runInInjectionContext(() => injectApiClient());
        await expect(api.get('/accounts')).rejects.toMatchObject({
            message: '[BCP] Internal failure (mapped)',
        });
    });

    it('executes multiple withErrorHandler hooks inside DI context and isolates throwing handlers', async () => {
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
                    withErrorHandler(() => {
                        throw new Error('first broken handler');
                    }),
                    withErrorHandler((error) => {
                        const log = inject(LOGGER_TOKEN);
                        log(`${error.status}:${error.message}`);
                    }),
                ),
            ],
        });

        const api = TestBed.runInInjectionContext(() => injectApiClient());
        await expect(api.get('/accounts')).rejects.toMatchObject({ status: 401 });
        expect(logged).toEqual(['401:Session expired']);
    });
});
