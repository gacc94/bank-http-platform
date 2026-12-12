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
    type HttpError,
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

    it('rejects withHttpInterceptors on a pre-constructed PlatformClient to prevent cross-route mutations', () => {
        const sharedClient = createPlatformClient({ baseUrl: 'http://bank.local/api', transport: okTransport() });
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

        expect(() => TestBed.runInInjectionContext(() => injectApiClient())).toThrow(
            'cannot be applied to a pre-constructed PlatformClient',
        );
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

    it('merges withHttpRetry options with baseConfig.retry instead of discarding earlier retry fields', async () => {
        let attempts = 0;
        const transport: HttpTransport = {
            send: async () => {
                attempts += 1;
                if (attempts <= 2) {
                    return { status: 503, ok: false, headers: new Headers(), data: { message: 'Unavailable' } };
                }
                return { status: 200, ok: true, headers: new Headers(), data: { merged: true } };
            },
        };
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', retry: { maxAttempts: 2 }, transport },
                    withHttpRetry({ baseDelayMs: 0 }),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const res = await api.get<{ merged: boolean }>('/accounts');

        expect({ attempts, data: res.data }).toEqual({
            attempts: 3,
            data: { merged: true },
        });
    });

    it('composes multiple withHttpErrorMapper features with Angular DI support', async () => {
        const PREFIX_TOKEN = new InjectionToken<string>('PREFIX_TOKEN');
        const transport: HttpTransport = {
            send: async () => ({
                status: 400,
                ok: false,
                headers: new Headers(),
                data: { message: 'Validation failure' },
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
            message: '[BCP] Validation failure (mapped)',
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

    it('forwards HttpErrorContext (method, url, durationMs) to withHttpErrorHandler callbacks', async () => {
        const contexts: unknown[] = [];
        const transport: HttpTransport = {
            send: async () => ({
                status: 400,
                ok: false,
                headers: new Headers(),
                data: { message: 'Invalid' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpErrorHandler((_error, context) => {
                        contexts.push(context);
                    }),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.post('/movements', { amount: 0 }).catch(() => {});

        expect(contexts).toEqual([
            {
                method: 'POST',
                url: 'http://bank.local/api/movements',
                durationMs: expect.any(Number),
            },
        ]);
    });

    it('supports errorMapper and onError arrays on baseConfig alongside withHttpErrorMapper and withHttpErrorHandler', async () => {
        const TAG_TOKEN = new InjectionToken<string>('TAG_TOKEN');
        const observed: string[] = [];
        const transport: HttpTransport = {
            send: async () => ({
                status: 422,
                ok: false,
                headers: new Headers(),
                data: { message: 'Amount invalid' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: TAG_TOKEN, useValue: 'DI' },
                provideHttpPlatform(
                    {
                        baseUrl: 'http://bank.local/api',
                        transport,
                        errorMapper: [
                            (err) => err.with({ reason: 'INVALID_AMOUNT' }),
                            (err) => err.with({ message: `[${inject(TAG_TOKEN)}] ${err.message}` }),
                        ],
                        onError: [
                            (err) => {
                                observed.push(`base1:${err.reason}`);
                            },
                            (err) => {
                                observed.push(`base2:${inject(TAG_TOKEN)}:${err.status}`);
                            },
                        ],
                    },
                    withHttpErrorMapper((err) => err.with({ message: `${err.message} (feature)` })),
                    withHttpErrorHandler((err) => {
                        observed.push(`feature:${err.message}`);
                    }),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const error = await api.post('/movements', { amount: -1 }).catch((err: unknown) => err);
        await Promise.resolve();

        expect({ error, observed }).toEqual({
            error: expect.objectContaining({
                reason: 'INVALID_AMOUNT',
                message: '[DI] Amount invalid (feature)',
            }),
            observed: ['base1:INVALID_AMOUNT', 'base2:DI:422', 'feature:[DI] Amount invalid (feature)'],
        });
    });

    it('accepts arrays directly in withHttpErrorMapper and withHttpErrorHandler with DI context and per-item isolation', async () => {
        const PREFIX_TOKEN = new InjectionToken<string>('PREFIX_TOKEN');
        const mapperBug = new Error('second mapper exploded');
        const observed: Array<{ tag: string; reason?: string; mapperError?: unknown }> = [];
        const transport: HttpTransport = {
            send: async () => ({
                status: 422,
                ok: false,
                headers: new Headers(),
                data: { code: 'INSUFFICIENT_FUNDS', message: 'Raw' },
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: PREFIX_TOKEN, useValue: 'BCP' },
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpErrorMapper([
                        (err) => {
                            const body = err.details as { code?: string } | undefined;
                            return body?.code ? err.with({ reason: body.code }) : err;
                        },
                        () => {
                            throw mapperBug;
                        },
                        (err) => err.with({ message: `[${inject(PREFIX_TOKEN)}] ${err.reason}` }),
                    ]),
                    withHttpErrorHandler([
                        () => {
                            throw new Error('broken first handler');
                        },
                        (err, ctx) => {
                            observed.push({
                                tag: `h2:${inject(PREFIX_TOKEN)}`,
                                reason: err.reason,
                                mapperError: ctx?.mapperError,
                            });
                        },
                        (err, ctx) => {
                            observed.push({
                                tag: 'h3',
                                reason: err.reason,
                                mapperError: ctx?.mapperError,
                            });
                        },
                    ]),
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const error = await api.post('/transfers', { amount: 500 }).catch((err: unknown) => err);
        await Promise.resolve();

        expect({ error, observed }).toEqual({
            error: expect.objectContaining({
                status: 422,
                reason: 'INSUFFICIENT_FUNDS',
                message: '[BCP] INSUFFICIENT_FUNDS',
            }),
            observed: [
                { tag: 'h2:BCP', reason: 'INSUFFICIENT_FUNDS', mapperError: mapperBug },
                { tag: 'h3', reason: 'INSUFFICIENT_FUNDS', mapperError: mapperBug },
            ],
        });
    });

    it('defensively snapshots feature arrays and accepts a single interceptor in withHttpInterceptors', async () => {
        const transport = okTransport();
        const mappersInput = [(err: HttpError) => err];
        const mapperFeature = withHttpErrorMapper(mappersInput);
        mappersInput.push((err: HttpError) => err.with({ message: 'mutated' }));

        const handlersInput = [() => {}];
        const handlerFeature = withHttpErrorHandler(handlersInput);
        handlersInput.push(() => {});

        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform(
                    { baseUrl: 'http://bank.local/api', transport },
                    withHttpInterceptors((req, next) =>
                        next({ ...req, headers: { ...req.headers, 'X-Single': 'yes' } }),
                    ),
                    mapperFeature,
                    withHttpErrorMapper([]),
                    handlerFeature,
                ),
            ],
        });
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        await api.get('/accounts');

        expect({
            sentHeaders: (transport.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.headers,
            mapperSnapshotsLength: mapperFeature.kind === 'errorMapper' ? mapperFeature.mappers.length : 0,
            handlerSnapshotsLength: handlerFeature.kind === 'errorHandler' ? handlerFeature.handlers.length : 0,
        }).toEqual({
            sentHeaders: expect.objectContaining({ 'X-Single': 'yes' }),
            mapperSnapshotsLength: 1,
            handlerSnapshotsLength: 1,
        });
    });
});
