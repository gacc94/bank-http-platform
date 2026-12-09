import { act, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import {
    HttpPlatformProvider,
    useApiClient,
    useHttpLoading,
    type HttpTransport,
    type RawResponse,
} from '../../src/index';

describe('useHttpLoading', () => {
    it('tracks global loading state reactively while tracked HTTP requests are in flight', async () => {
        let resolveRequest: ((res: RawResponse) => void) | undefined;
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveRequest = resolve;
                }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () => ({
                api: useApiClient(),
                isLoading: useHttpLoading(),
            }),
            { wrapper },
        );

        expect(result.current.isLoading).toBe(false);

        let pending: Promise<unknown> | undefined;
        act(() => {
            pending = result.current.api.get('/accounts');
        });
        expect(result.current.isLoading).toBe(true);

        await act(async () => {
            resolveRequest?.({ status: 200, ok: true, headers: new Headers(), data: [] });
            await pending;
        });

        expect(result.current.isLoading).toBe(false);
    });

    it('ignores silent requests configured with trackLoading: false', async () => {
        let resolveRequest: ((res: RawResponse) => void) | undefined;
        const transport: HttpTransport = {
            send: () =>
                new Promise<RawResponse>((resolve) => {
                    resolveRequest = resolve;
                }),
        };

        const wrapper = ({ children }: { children: ReactNode }) => (
            <HttpPlatformProvider config={{ baseUrl: 'http://bank.local/api', transport }}>
                {children}
            </HttpPlatformProvider>
        );

        const { result } = renderHook(
            () => ({
                api: useApiClient(),
                isLoading: useHttpLoading(),
            }),
            { wrapper },
        );

        let pending: Promise<unknown> | undefined;
        act(() => {
            pending = result.current.api.get('/telemetry', { trackLoading: false });
        });
        expect(result.current.isLoading).toBe(false);

        await act(async () => {
            resolveRequest?.({ status: 200, ok: true, headers: new Headers(), data: null });
            await pending;
        });

        expect(result.current.isLoading).toBe(false);
    });
});
