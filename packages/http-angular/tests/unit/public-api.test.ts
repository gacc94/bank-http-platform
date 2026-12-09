import { describe, expect, expectTypeOf, it } from 'vitest';

import * as api from '../../src/index';
import type {
    HttpMutationCallbackPhase,
    HttpMutationRef,
    HttpMutationState,
    HttpMutationStatus,
    HttpPlatformFeature,
    HttpPlatformInput,
    HttpPlatformInterceptor,
    HttpPlatformResponse,
    HttpResourceRef,
    HttpResourceState,
    HttpResourceStatus,
    PlatformFnMutationConfig,
    PlatformRequestMutationConfig,
    ResourceFetcherFn,
    ResourceRequest,
    UnwrapHttpResponse,
} from '../../src/index';

describe('@bank/http-angular public API surface', () => {
    it('maintains a stable, collision-free v1 runtime export surface', () => {
        expect(Object.keys(api).toSorted()).toEqual([
            'HTTP_PLATFORM_CLIENT',
            'HttpError',
            'PlatformClient',
            'createPlatformClient',
            'injectApiClient',
            'injectHttpLoading',
            'injectMutation',
            'injectPlatformClient',
            'injectResource',
            'isHttpError',
            'isPlatformClient',
            'provideHttpPlatform',
            'withHttpErrorHandler',
            'withHttpErrorMapper',
            'withHttpInterceptors',
            'withHttpRetry',
        ]);
    });

    it('preserves collision-free public TypeScript contract exports', () => {
        expectTypeOf<HttpResourceStatus>().toEqualTypeOf<'idle' | 'loading' | 'success' | 'error'>();
        expectTypeOf<HttpMutationStatus>().toEqualTypeOf<'idle' | 'loading' | 'success' | 'error'>();
        expectTypeOf<HttpMutationCallbackPhase>().toEqualTypeOf<'onSuccess' | 'onError'>();
        expectTypeOf<HttpResourceRef<string>['state']>().toMatchTypeOf<() => HttpResourceState<string>>();
        expectTypeOf<HttpMutationRef<number, string>['state']>().toMatchTypeOf<() => HttpMutationState<string>>();
        expectTypeOf<HttpPlatformInterceptor>().toBeFunction();
        expectTypeOf<HttpPlatformResponse<string>['data']>().toEqualTypeOf<string>();
        expectTypeOf<HttpPlatformFeature['kind']>().toEqualTypeOf<
            'interceptors' | 'retry' | 'errorMapper' | 'errorHandler'
        >();
        expectTypeOf<HttpPlatformInput>().not.toBeNever();
        expectTypeOf<ResourceFetcherFn<string, readonly [string, { page: number }]>>().toBeFunction();
        expectTypeOf<ResourceRequest['url']>().toEqualTypeOf<string>();
        expectTypeOf<UnwrapHttpResponse<HttpPlatformResponse<number>>>().toEqualTypeOf<number>();
        expectTypeOf<PlatformRequestMutationConfig<number, string>['request']>().toBeFunction();
        expectTypeOf<PlatformFnMutationConfig<number, HttpPlatformResponse<string>>['mutationFn']>().toBeFunction();
    });
});
