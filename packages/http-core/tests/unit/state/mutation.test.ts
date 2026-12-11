import { describe, expect, it, vi } from 'vitest';

import { HttpError, Mutation, type MutationCallbackPhase } from '../../../src/index';

describe('Mutation', () => {
    it('starts in idle state', () => {
        const mutation = new Mutation<number, string>(async (n) => String(n));

        const snapshot = mutation.getSnapshot();

        expect(snapshot).toEqual({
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

        expect({
            data,
            statuses,
            snapshot: mutation.getSnapshot(),
            onSuccessCalls: onSuccess.mock.calls,
        }).toEqual({
            data: 'mov-7',
            statuses: ['loading', 'success'],
            snapshot: { status: 'success', data: 'mov-7', error: undefined },
            onSuccessCalls: [['mov-7', 7]],
        });
    });

    it('transitions to error, invokes onError, and rejects on mutateAsync() failure', async () => {
        const failure = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 400,
            message: 'Invalid amount',
        });
        const onError = vi.fn<(err: HttpError, vars: number) => void>();
        const mutation = new Mutation<number, string>(() => Promise.reject(failure), { onError });

        const thrown = await mutation.mutateAsync(0).catch((err: unknown) => err);

        expect({
            thrown,
            snapshot: mutation.getSnapshot(),
            onErrorCalls: onError.mock.calls,
        }).toEqual({
            thrown: failure,
            snapshot: { status: 'error', data: undefined, error: failure },
            onErrorCalls: [[failure, 0]],
        });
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

        expect({ data, snapshot: mutation.getSnapshot() }).toEqual({
            data: { id: 'mov-100' },
            snapshot: { status: 'success', data: { id: 'mov-100' }, error: undefined },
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

        const thrown = await mutation.mutateAsync('payload').catch((err: unknown) => err);

        expect({ thrown, snapshotError: mutation.getSnapshot().error }).toEqual({
            thrown: failure,
            snapshotError: failure,
        });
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

        const thrown = await mutation.mutateAsync('payload').catch((err: unknown) => err);

        expect({ thrown, snapshotError: mutation.getSnapshot().error }).toEqual({
            thrown: failure,
            snapshotError: failure,
        });
    });

    it('reports onSuccess callback failures to onCallbackError while keeping success state', async () => {
        const callbackFailure = new Error('post-success UI hook failed');
        const onCallbackError = vi.fn<(error: unknown, phase: MutationCallbackPhase, vars: string) => void>();
        const mutation = new Mutation<string, { id: string }>(async () => ({ id: 'mov-101' }), {
            onSuccess: () => {
                throw callbackFailure;
            },
            onCallbackError,
        });

        const data = await mutation.mutateAsync('transfer-1');

        expect({
            data,
            status: mutation.getSnapshot().status,
            callbackErrorCalls: onCallbackError.mock.calls,
        }).toEqual({
            data: { id: 'mov-101' },
            status: 'success',
            callbackErrorCalls: [[callbackFailure, 'onSuccess', 'transfer-1']],
        });
    });

    it('reports onError callback failures to onCallbackError while preserving the original HttpError', async () => {
        const failure = new HttpError({
            code: 'HTTP_CLIENT_ERROR',
            status: 422,
            message: 'Insufficient funds',
        });
        const callbackFailure = new Error('async telemetry failed');
        const onCallbackError = vi.fn<(error: unknown, phase: MutationCallbackPhase, vars: string) => void>();
        const mutation = new Mutation<string, void>(() => Promise.reject(failure), {
            onError: async () => {
                await Promise.resolve();
                throw callbackFailure;
            },
            onCallbackError,
        });

        const thrown = await mutation.mutateAsync('transfer-2').catch((err: unknown) => err);

        expect({
            thrown,
            callbackErrorCalls: onCallbackError.mock.calls,
        }).toEqual({
            thrown: failure,
            callbackErrorCalls: [[callbackFailure, 'onError', 'transfer-2']],
        });
    });

    it('isolates errors thrown by onCallbackError itself so the mutation outcome stays intact', async () => {
        const mutation = new Mutation<string, { id: string }>(async () => ({ id: 'mov-102' }), {
            onSuccess: () => {
                throw new Error('ui error');
            },
            onCallbackError: async () => {
                await Promise.resolve();
                throw new Error('telemetry itself failed');
            },
        });

        const data = await mutation.mutateAsync('transfer-3');

        expect({ data, status: mutation.getSnapshot().status }).toEqual({
            data: { id: 'mov-102' },
            status: 'success',
        });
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

    it('returns a referentially stable frozen snapshot when state has not changed', async () => {
        const mutation = new Mutation<number, string>(async (n) => `mov-${n}`);
        const { getSnapshot } = mutation;

        const idleFirst = getSnapshot();
        const idleSecond = getSnapshot();
        await mutation.mutateAsync(1);
        const settledFirst = getSnapshot();
        const settledSecond = getSnapshot();

        expect({
            idleStable: Object.is(idleFirst, idleSecond),
            settledStable: Object.is(settledFirst, settledSecond),
            changedAfterMutation: !Object.is(idleFirst, settledFirst),
            frozen: Object.isFrozen(settledFirst),
        }).toEqual({
            idleStable: true,
            settledStable: true,
            changedAfterMutation: true,
            frozen: true,
        });
    });
});
