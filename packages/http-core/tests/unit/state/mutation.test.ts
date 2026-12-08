import { describe, expect, it, vi } from 'vitest';

import { HttpError, Mutation } from '../../../src/index.js';

describe('Mutation', () => {
    it('starts in idle state', () => {
        const mutation = new Mutation<number, string>(async (n) => String(n));

        expect(mutation.getSnapshot()).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
        });
    });

    it('transitions through loading -> success and invokes onSuccess on mutateAsync()', async () => {
        const onSuccess = vi.fn<(data: string, vars: number) => void>();
        const mutation = new Mutation<number, string>(async (n) => `mov-${n}`, { onSuccess });
        const statuses: string[] = [];

        mutation.subscribe(() => statuses.push(mutation.getSnapshot().status));

        const data = await mutation.mutateAsync(7);

        expect(data).toBe('mov-7');
        expect(statuses).toEqual(['loading', 'success']);
        expect(mutation.getSnapshot().data).toBe('mov-7');
        expect(onSuccess).toHaveBeenCalledWith('mov-7', 7);
    });

    it('transitions to error, invokes onError, and rejects on mutateAsync() failure', async () => {
        const failure = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 400,
            message: 'Invalid amount',
        });
        const onError = vi.fn<(err: HttpError, vars: number) => void>();
        const mutation = new Mutation<number, string>(() => Promise.reject(failure), { onError });

        await expect(mutation.mutateAsync(0)).rejects.toBe(failure);

        expect(mutation.getSnapshot()).toEqual({
            status: 'error',
            data: undefined,
            error: failure,
        });
        expect(onError).toHaveBeenCalledWith(failure, 0);
    });

    it('captures errors in state without unhandled rejections when invoked via mutate()', async () => {
        const failure = new HttpError({
            code: 'HTTP_SERVER_ERROR',
            status: 500,
            message: 'Server failed',
        });
        const mutation = new Mutation<string, void>(() => Promise.reject(failure));

        mutation.mutate('payload');
        await Promise.resolve();

        expect(mutation.getSnapshot()).toEqual({
            status: 'error',
            data: undefined,
            error: failure,
        });
    });

    it('keeps success state and resolves data even when onSuccess callback throws after write', async () => {
        const mutation = new Mutation<string, { id: string }>(async () => ({ id: 'mov-100' }), {
            onSuccess: () => {
                throw new Error('post-success UI hook failed');
            },
        });

        const data = await mutation.mutateAsync('payload');

        expect(data).toEqual({ id: 'mov-100' });
        expect(mutation.getSnapshot()).toEqual({
            status: 'success',
            data: { id: 'mov-100' },
            error: undefined,
        });
    });

    it('preserves and rethrows the original HttpError even when onError callback throws', async () => {
        const failure = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Insufficient funds',
        });
        const mutation = new Mutation<string, void>(() => Promise.reject(failure), {
            onError: () => {
                throw new Error('broken toast');
            },
        });

        await expect(mutation.mutateAsync('payload')).rejects.toBe(failure);
        expect(mutation.getSnapshot().error).toBe(failure);
    });

    it('preserves the original HttpError without unhandled rejection when async onError rejects', async () => {
        const failure = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Insufficient funds',
        });
        const mutation = new Mutation<string, void>(() => Promise.reject(failure), {
            onError: async () => {
                await Promise.resolve();
                throw new Error('async logger failed');
            },
        });

        await expect(mutation.mutateAsync('payload')).rejects.toBe(failure);
        expect(mutation.getSnapshot().error).toBe(failure);
    });

    it('ignores stale completion when reset() is called mid-flight', async () => {
        let resolveSlow: ((value: string) => void) | undefined;
        const mutation = new Mutation<void, string>(
            () =>
                new Promise<string>((resolve) => {
                    resolveSlow = resolve;
                }),
        );

        const pending = mutation.mutateAsync(undefined);
        mutation.reset();
        resolveSlow?.('stale-result');
        await pending;

        expect(mutation.getSnapshot()).toEqual({
            status: 'idle',
            data: undefined,
            error: undefined,
        });
    });
});
