import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    type DestroyRef,
    type Injector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import {
    HTTP_PLATFORM_CLIENT,
    createPlatformClient,
    injectApiClient,
    injectHttpLoading,
    provideHttpPlatform,
    type HttpTransport,
    type RawResponse,
} from '../../src/index';

describe('injectHttpLoading', () => {
    it('tracks global loading state reactively across overlapping HTTP requests', async () => {
        const resolvers: Array<(res: RawResponse) => void> = [];
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolvers.push(resolve);
                }),
        };
        TestBed.configureTestingModule({
            providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
        });
        const isGlobalLoading = TestBed.runInInjectionContext(() => injectHttpLoading());
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const beforeRequests = isGlobalLoading();
        const req1 = api.get('/accounts');
        const req2 = api.get('/movements');
        const whileBothPending = isGlobalLoading();
        resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req1;
        const afterFirstCompletes = isGlobalLoading();
        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req2;
        const afterAllComplete = isGlobalLoading();

        expect({
            beforeRequests,
            whileBothPending,
            afterFirstCompletes,
            afterAllComplete,
        }).toEqual({
            beforeRequests: false,
            whileBothPending: true,
            afterFirstCompletes: true,
            afterAllComplete: false,
        });
    });

    it('unsubscribes automatically from LoadingManager when the host injector is destroyed', () => {
        TestBed.configureTestingModule({
            providers: [
                provideHttpPlatform({
                    baseUrl: 'http://bank.local/api',
                    transport: { send: async () => ({ status: 200, ok: true, headers: new Headers(), data: null }) },
                }),
            ],
        });
        const parentInjector = TestBed.inject(EnvironmentInjector);
        const childInjector = createEnvironmentInjector([], parentInjector);
        const api = TestBed.runInInjectionContext(() => injectApiClient());
        runInInjectionContext(childInjector, () => {
            injectHttpLoading();
        });

        const observedBeforeDestroy = api.loading.hasObservers;
        childInjector.destroy();
        const observedAfterDestroy = api.loading.hasObservers;

        expect({ observedBeforeDestroy, observedAfterDestroy }).toEqual({
            observedBeforeDestroy: true,
            observedAfterDestroy: false,
        });
    });

    it('throws a descriptive error when given an Injector without DestroyRef', () => {
        const bareClient = createPlatformClient({
            transport: { send: async () => ({ status: 200, ok: true, headers: new Headers(), data: null }) },
        });
        const injectorWithoutDestroyRef: Injector = {
            get: <T>(token: unknown, notFoundValue?: T): T =>
                (token === HTTP_PLATFORM_CLIENT ? bareClient : notFoundValue) as T,
        };

        expect(() => injectHttpLoading({ injector: injectorWithoutDestroyRef })).toThrow(/DestroyRef/);
    });

    it('accepts an explicit destroyRef when using an Injector without DestroyRef and unsubscribes on destroy', () => {
        const bareClient = createPlatformClient({
            transport: { send: async () => ({ status: 200, ok: true, headers: new Headers(), data: null }) },
        });
        const injectorWithoutDestroyRef: Injector = {
            get: <T>(token: unknown, notFoundValue?: T): T =>
                (token === HTTP_PLATFORM_CLIENT ? bareClient : notFoundValue) as T,
        };
        let destroyCallback: (() => void) | undefined;
        const customDestroyRef = {
            destroyed: false,
            onDestroy: (fn: () => void) => {
                destroyCallback = fn;
                return () => {};
            },
        } as unknown as DestroyRef;

        injectHttpLoading({ injector: injectorWithoutDestroyRef, destroyRef: customDestroyRef });
        const observedBeforeDestroy = bareClient.http.loading.hasObservers;
        destroyCallback?.();

        expect({
            observedBeforeDestroy,
            observedAfterDestroy: bareClient.http.loading.hasObservers,
        }).toEqual({
            observedBeforeDestroy: true,
            observedAfterDestroy: false,
        });
    });

    it('suppresses loading flicker for fast requests when delayMs is set and activates once threshold elapses', async () => {
        vi.useFakeTimers();
        try {
            const resolvers: Array<(res: RawResponse) => void> = [];
            const transport: HttpTransport = {
                send: () =>
                    new Promise<RawResponse>((resolve) => {
                        resolvers.push(resolve);
                    }),
            };
            TestBed.configureTestingModule({
                providers: [provideHttpPlatform({ baseUrl: 'http://bank.local/api', transport })],
            });
            const isLoading = TestBed.runInInjectionContext(() => injectHttpLoading({ delayMs: 150 }));
            const api = TestBed.runInInjectionContext(() => injectApiClient());

            // Fast request (< 150ms): never turns visible
            const fastReq = api.get('/fast');
            vi.advanceTimersByTime(50);
            const duringFast = isLoading();
            resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: null });
            await fastReq;
            vi.advanceTimersByTime(200);
            const afterFast = isLoading();

            // Slow request (>= 150ms): turns visible after threshold, hides immediately on completion
            const slowReq = api.get('/slow');
            vi.advanceTimersByTime(100);
            const beforeThreshold = isLoading();
            vi.advanceTimersByTime(50);
            const afterThreshold = isLoading();
            resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: null });
            await slowReq;
            const afterSlow = isLoading();

            expect({
                duringFast,
                afterFast,
                beforeThreshold,
                afterThreshold,
                afterSlow,
            }).toEqual({
                duringFast: false,
                afterFast: false,
                beforeThreshold: false,
                afterThreshold: true,
                afterSlow: false,
            });
        } finally {
            vi.useRealTimers();
        }
    });
});
