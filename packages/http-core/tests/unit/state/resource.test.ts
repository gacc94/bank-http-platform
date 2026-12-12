import { describe, expect, it, vi } from 'vitest';

import { HttpError, Resource } from '../../../src/index';

describe('Resource', () => {
    it('starts in idle state with no data, no error, and isFetching false', () => {
        const resource = new Resource(async () => ['acc-1']);

        const snapshot = resource.getSnapshot();

        expect(snapshot).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
            isFetching: false,
        });
    });

    it('emits exactly one atomic commit for loading and one for success (no double render)', async () => {
        const resource = new Resource(async () => ['acc-1']);
        const transitions: Array<{ status: string; isFetching: boolean; data: string[] | undefined }> = [];
        resource.subscribe(() => {
            const snap = resource.getSnapshot();
            transitions.push({ status: snap.status, isFetching: snap.isFetching, data: snap.data });
        });

        await resource.fetch();

        expect(transitions).toEqual([
            { status: 'loading', isFetching: true, data: undefined },
            { status: 'success', isFetching: false, data: ['acc-1'] },
        ]);
    });

    it('emits one atomic error commit with normalized HttpError on failure', async () => {
        const failure = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            message: 'Database down',
        });
        const resource = new Resource(async () => {
            throw failure;
        });
        const transitions: Array<{ status: string; isFetching: boolean; error: HttpError | undefined }> = [];
        resource.subscribe(() => {
            const snap = resource.getSnapshot();
            transitions.push({ status: snap.status, isFetching: snap.isFetching, error: snap.error });
        });

        await resource.fetch();

        expect(transitions).toEqual([
            { status: 'loading', isFetching: true, error: undefined },
            { status: 'error', isFetching: false, error: failure },
        ]);
    });

    it('deduplicates concurrent fetch() calls sharing the same in-flight promise', async () => {
        let resolveFetch: ((value: string[]) => void) | undefined;
        const fetcher = vi.fn<() => Promise<string[]>>(
            () =>
                new Promise<string[]>((resolve) => {
                    resolveFetch = resolve;
                }),
        );
        const resource = new Resource(fetcher);

        const first = resource.fetch();
        const second = resource.fetch();
        resolveFetch?.(['acc-1']);
        await Promise.all([first, second]);

        expect({ calls: fetcher.mock.calls.length, data: resource.getSnapshot().data }).toEqual({
            calls: 1,
            data: ['acc-1'],
        });
    });

    it('fetches via fetchIfIdle() only when status is idle', async () => {
        const fetcher = vi.fn<() => Promise<number>>().mockResolvedValue(42);
        const resource = new Resource(fetcher);

        await resource.fetchIfIdle();
        await resource.fetchIfIdle();

        expect({ calls: fetcher.mock.calls.length, data: resource.getSnapshot().data }).toEqual({
            calls: 1,
            data: 42,
        });
    });

    it('keeps previous data visible while isFetching is true during a background refetch', async () => {
        let count = 0;
        let resolveSecond: ((value: number) => void) | undefined;
        const resource = new Resource<number>(() => {
            count += 1;
            if (count === 1) return Promise.resolve(100);
            return new Promise<number>((resolve) => {
                resolveSecond = resolve;
            });
        });
        await resource.fetch();

        const refetchPromise = resource.fetch();
        const whileRefetching = resource.getSnapshot();
        resolveSecond?.(250);
        await refetchPromise;
        const afterRefetch = resource.getSnapshot();

        expect({ whileRefetching, afterRefetch }).toEqual({
            whileRefetching: { status: 'success', data: 100, error: undefined, isFetching: true },
            afterRefetch: { status: 'success', data: 250, error: undefined, isFetching: false },
        });
    });

    it('aborts the active AbortSignal on cancel() without transitioning into error state', async () => {
        let capturedSignal: AbortSignal | undefined;
        const resource = new Resource<string>((signal) => {
            capturedSignal = signal;
            return new Promise<string>((_, reject) => {
                signal.addEventListener('abort', () => {
                    reject(new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted' }));
                });
            });
        });

        const promise = resource.fetch();
        resource.cancel();
        await promise;

        expect({ aborted: capturedSignal?.aborted, snapshot: resource.getSnapshot() }).toEqual({
            aborted: true,
            snapshot: { status: 'idle', data: undefined, error: undefined, isFetching: false },
        });
    });

    it('uses updated closure after setFetcher() on subsequent refetches', async () => {
        const resource = new Resource<string>(async () => 'v1');
        await resource.fetch();

        resource.setFetcher(async () => 'v2');
        await resource.fetch();

        expect(resource.getSnapshot().data).toBe('v2');
    });

    it('normalizes synchronous throws inside fetcher into error state without getting stuck in isFetching', async () => {
        const boom = new Error('sync boom');
        const resource = new Resource<string>(() => {
            throw boom;
        });

        await resource.fetch();

        expect(resource.getSnapshot()).toMatchObject({
            status: 'error',
            isFetching: false,
            error: expect.objectContaining({
                code: 'UNKNOWN_ERROR',
                message: 'Unexpected HTTP error',
                cause: boom,
            }),
        });
    });

    it('cancels an in-flight request and resolves fresh data on refetch()', async () => {
        const signals: AbortSignal[] = [];
        let resolveFirst: ((value: string) => void) | undefined;
        const resource = new Resource<string>((signal) => {
            signals.push(signal);
            if (signals.length === 1) {
                return new Promise<string>((resolve) => {
                    resolveFirst = resolve;
                });
            }
            return Promise.resolve('fresh-post-mutation');
        });

        const slowFirst = resource.fetch();
        const forcedSecond = resource.refetch();
        resolveFirst?.('stale-pre-mutation');
        await Promise.all([slowFirst, forcedSecond]);

        expect({
            firstAborted: signals[0]?.aborted,
            snapshot: resource.getSnapshot(),
        }).toEqual({
            firstAborted: true,
            snapshot: {
                status: 'success',
                data: 'fresh-post-mutation',
                error: undefined,
                isFetching: false,
            },
        });
    });

    it('transitions back to success with previous data when a retry after failure is cancelled', async () => {
        let attempt = 0;
        const resource = new Resource<string>((signal) => {
            attempt += 1;
            if (attempt === 1) return Promise.resolve('cached-accounts');
            if (attempt === 2) {
                return Promise.reject(
                    new HttpError({ code: 'HTTP_SERVER_ERROR', status: 503, message: 'Temporary outage' }),
                );
            }
            return new Promise<string>((_, reject) => {
                signal.addEventListener('abort', () => {
                    reject(new HttpError({ code: 'ABORTED_ERROR', message: 'Aborted' }));
                });
            });
        });
        await resource.fetch();
        await resource.fetch();

        const retryPromise = resource.fetch();
        const whileRetrying = resource.getSnapshot();
        resource.cancel();
        await retryPromise;
        const afterCancel = resource.getSnapshot();

        expect({ whileRetrying, afterCancel }).toEqual({
            whileRetrying: { status: 'success', data: 'cached-accounts', error: undefined, isFetching: true },
            afterCancel: { status: 'success', data: 'cached-accounts', error: undefined, isFetching: false },
        });
    });

    it('cancels active work and restores initial idle state on reset()', async () => {
        const resource = new Resource<string>(async () => 'loaded');
        await resource.fetch();

        resource.reset();

        expect(resource.getSnapshot()).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
            isFetching: false,
        });
    });

    it('returns a referentially stable frozen snapshot when state has not changed', async () => {
        const resource = new Resource<string>(async () => 'acc-1');
        const { getSnapshot } = resource;

        const idleFirst = getSnapshot();
        const idleSecond = getSnapshot();
        await resource.fetch();
        const loadedFirst = getSnapshot();
        const loadedSecond = getSnapshot();

        expect({
            idleStable: Object.is(idleFirst, idleSecond),
            loadedStable: Object.is(loadedFirst, loadedSecond),
            changedAfterFetch: !Object.is(idleFirst, loadedFirst),
            frozen: Object.isFrozen(loadedFirst),
        }).toEqual({
            idleStable: true,
            loadedStable: true,
            changedAfterFetch: true,
            frozen: true,
        });
    });
});
