import { describe, expect, it, vi } from 'vitest';

import {
    HttpError,
    InterceptorManager,
    runInterceptorPipeline,
    type HttpResponse,
    type NormalizedRequest,
} from '../../../src/index';

const createRequest = (): NormalizedRequest => ({
    method: 'GET',
    url: 'http://bank.local/api/accounts',
    headers: {},
    timeoutMs: 1_000,
    correlationId: 'corr-1',
});

const createOkResponse = (data: unknown = { ok: true }): HttpResponse<unknown> => ({
    data,
    status: 200,
    headers: new Headers(),
    durationMs: 10,
    correlationId: 'corr-1',
});

describe('InterceptorManager & runInterceptorPipeline', () => {
    it('calls terminal handler directly when no interceptors are registered', async () => {
        const terminal = vi
            .fn<(req: NormalizedRequest) => Promise<HttpResponse<unknown>>>()
            .mockResolvedValue(createOkResponse('direct'));

        const res = await runInterceptorPipeline([], createRequest(), terminal);

        expect({ data: res.data, terminalCalls: terminal.mock.calls.length }).toEqual({
            data: 'direct',
            terminalCalls: 1,
        });
    });

    it('executes interceptors in onion order (before -> terminal -> after)', async () => {
        const trace: string[] = [];
        const manager = new InterceptorManager([
            async (req, next) => {
                trace.push('first:before');
                const res = await next(req);
                trace.push('first:after');
                return res;
            },
            async (req, next) => {
                trace.push('second:before');
                const res = await next(req);
                trace.push('second:after');
                return res;
            },
        ]);

        await runInterceptorPipeline(manager.snapshot(), createRequest(), async () => {
            trace.push('terminal');
            return createOkResponse();
        });

        expect(trace).toEqual(['first:before', 'second:before', 'terminal', 'second:after', 'first:after']);
    });

    it('propagates mutated request headers downstream to the terminal handler', async () => {
        const manager = new InterceptorManager([
            (req, next) =>
                next({
                    ...req,
                    headers: { ...req.headers, Authorization: 'Bearer token-123' },
                }),
        ]);
        const terminal = vi
            .fn<(req: NormalizedRequest) => Promise<HttpResponse<unknown>>>()
            .mockResolvedValue(createOkResponse());

        await runInterceptorPipeline(manager.snapshot(), createRequest(), terminal);

        expect(terminal).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer token-123' }),
            }),
        );
    });

    it('removes a dynamically registered interceptor idempotently when unsubscribed', async () => {
        const manager = new InterceptorManager();
        const spy = vi.fn<(req: NormalizedRequest) => void>();
        const remove = manager.use((req, next) => {
            spy(req);
            return next(req);
        });

        remove();
        remove();
        await runInterceptorPipeline(manager.snapshot(), createRequest(), async () => createOkResponse());

        expect(spy).not.toHaveBeenCalled();
    });

    it('keeps a second registration of the same interceptor intact when the first unsubscribe is called twice', async () => {
        const manager = new InterceptorManager();
        const spy = vi.fn<(req: NormalizedRequest) => void>();
        const shared = (req: NormalizedRequest, next: (r: NormalizedRequest) => Promise<HttpResponse<unknown>>) => {
            spy(req);
            return next(req);
        };
        const removeFirst = manager.use(shared);
        manager.use(shared);

        removeFirst();
        removeFirst();
        await runInterceptorPipeline(manager.snapshot(), createRequest(), async () => createOkResponse());

        expect(spy).toHaveBeenCalledTimes(1);
    });

    it('allows an interceptor to recover from a 401 error and retry with a refreshed token', async () => {
        let attempts = 0;
        const manager = new InterceptorManager([
            async (req, next) => {
                try {
                    return await next(req);
                } catch {
                    return next({
                        ...req,
                        headers: { ...req.headers, Authorization: 'Bearer refreshed' },
                    });
                }
            },
        ]);

        const res = await runInterceptorPipeline(manager.snapshot(), createRequest(), async (req) => {
            attempts += 1;
            if (attempts === 1) {
                throw new HttpError({
                    code: 'HTTP_CLIENT_ERROR',
                    status: 401,
                    message: 'Expired',
                });
            }
            return createOkResponse({ auth: req.headers.Authorization });
        });

        expect({ attempts, data: res.data }).toEqual({
            attempts: 2,
            data: { auth: 'Bearer refreshed' },
        });
    });
});
