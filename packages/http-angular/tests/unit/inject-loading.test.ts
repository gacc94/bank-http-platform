import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import {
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

        expect(isGlobalLoading()).toBe(false);

        const req1 = api.get('/accounts');
        const req2 = api.get('/movements');
        expect(isGlobalLoading()).toBe(true);

        resolvers[0]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req1;
        expect(isGlobalLoading()).toBe(true);

        resolvers[1]?.({ status: 200, ok: true, headers: new Headers(), data: [] });
        await req2;
        expect(isGlobalLoading()).toBe(false);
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
