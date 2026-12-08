import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import {
    injectApiClient,
    injectHttpLoading,
    injectHttpLoadingState,
    provideHttpPlatform,
    type HttpTransport,
    type RawResponse,
} from '../../src/index';

describe('injectHttpLoading & injectHttpLoadingState', () => {
    it('tracks global loading state and pendingCount reactively across concurrent requests', async () => {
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
        const loadingState = TestBed.runInInjectionContext(() => injectHttpLoadingState());
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        expect(isGlobalLoading()).toBe(false);
        expect(loadingState().pendingCount).toBe(0);

        const req1 = api.get('/accounts');
        const req2 = api.get('/movements');

        expect(isGlobalLoading()).toBe(true);
        expect(loadingState().pendingCount).toBe(2);

        resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req1;
        expect(isGlobalLoading()).toBe(true);
        expect(loadingState().pendingCount).toBe(1);

        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req2;
        expect(isGlobalLoading()).toBe(false);
        expect(loadingState().pendingCount).toBe(0);
    });

    it('filters loading state by static route path and custom loadingKey', async () => {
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

        const isAccountsLoading = TestBed.runInInjectionContext(() => injectHttpLoading('accounts/'));
        const isCustomLoading = TestBed.runInInjectionContext(() => injectHttpLoading('transfer-submit'));
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const req = api.get('/accounts');
        expect(isAccountsLoading()).toBe(true);
        expect(isCustomLoading()).toBe(false);

        const customReq = api.post('/movements', { amount: 10 }, { loadingKey: 'transfer-submit' });
        expect(isCustomLoading()).toBe(true);

        resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req;
        expect(isAccountsLoading()).toBe(false);
        expect(isCustomLoading()).toBe(true);

        resolvers[1]?.({ status: 201, ok: true, headers: new Headers(), data: {} });
        await customReq;
        expect(isCustomLoading()).toBe(false);
    });

    it('reacts to dynamic Signal keys and returns false when the key function resolves to undefined', async () => {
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

        const selectedId = signal<string | undefined>(undefined);
        const isDetailLoading = TestBed.runInInjectionContext(() =>
            injectHttpLoading(() => (selectedId() ? `/accounts/${selectedId()}` : undefined)),
        );
        const api = TestBed.runInInjectionContext(() => injectApiClient());

        const req = api.get('/accounts/acc-2');
        expect(isDetailLoading()).toBe(false);

        selectedId.set('acc-2');
        expect(isDetailLoading()).toBe(true);

        resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: {} });
        await req;
        expect(isDetailLoading()).toBe(false);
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
        expect(api.loading.hasObservers).toBe(true);

        childInjector.destroy();
        expect(api.loading.hasObservers).toBe(false);
    });
});
