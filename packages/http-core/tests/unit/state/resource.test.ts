import { describe, expect, it, vi } from 'vitest';

import { HttpError, Resource } from '../../../src/index.js';

describe('Resource', () => {
    it('starts in idle state with no data, no error, and isFetching false', () => {
        const resource = new Resource(async () => ['acc-1']);

        expect(resource.getSnapshot()).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
            isFetching: false,
        });
    });

    it('emits exactly one atomic commit for loading and one for success (no double render)', async () => {
        const resource = new Resource(async () => ['acc-1']);
        const transitions: Array<{ status: string; isFetching: boolean }> = [];

        resource.subscribe(() => {
            const snap = resource.getSnapshot();
            transitions.push({ status: snap.status, isFetching: snap.isFetching });
        });

        await resource.fetch();

        expect(transitions).toEqual([
            { status: 'loading', isFetching: true },
            { status: 'success', isFetching: false },
        ]);
        expect(resource.getSnapshot().data).toEqual(['acc-1']);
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
        const transitions: Array<{ status: string; isFetching: boolean }> = [];

        resource.subscribe(() => {
            const snap = resource.getSnapshot();
            transitions.push({ status: snap.status, isFetching: snap.isFetching });
        });

        await resource.fetch();

        expect(transitions).toEqual([
            { status: 'loading', isFetching: true },
            { status: 'error', isFetching: false },
        ]);
        expect(resource.getSnapshot().error).toBe(failure);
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

        expect(fetcher).toHaveBeenCalledTimes(1);
        resolveFetch?.(['acc-1']);
        await Promise.all([first, second]);

        expect(resource.getSnapshot().data).toEqual(['acc-1']);
    });

    it('fetches via fetchIfIdle() only when status is idle', async () => {
        const fetcher = vi.fn<() => Promise<number>>().mockResolvedValue(42);
        const resource = new Resource(fetcher);

        await resource.fetchIfIdle();
        await resource.fetchIfIdle();

        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(resource.getSnapshot().data).toBe(42);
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

        expect(resource.getSnapshot()).toMatchObject({
            status: 'success',
            data: 100,
            isFetching: true,
        });

        resolveSecond?.(250);
        await refetchPromise;

        expect(resource.getSnapshot()).toMatchObject({
            status: 'success',
            data: 250,
            isFetching: false,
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

        expect(capturedSignal?.aborted).toBe(true);
        expect(resource.getSnapshot()).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
            isFetching: false,
        });
    });

    it('uses updated closure after setFetcher() on subsequent refetches', async () => {
        const resource = new Resource<string>(async () => 'v1');
        await resource.fetch();
        expect(resource.getSnapshot().data).toBe('v1');

        resource.setFetcher(async () => 'v2');
        await resource.fetch();
        expect(resource.getSnapshot().data).toBe('v2');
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
});
