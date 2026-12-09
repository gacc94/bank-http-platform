import { describe, expect, expectTypeOf, it } from 'vitest';

import * as api from '../../src/index';
import type {
    HttpMutationCallbackPhase,
    HttpMutationResult,
    HttpMutationState,
    HttpMutationStatus,
    HttpPlatformInterceptor,
    HttpPlatformProviderProps,
    HttpPlatformResponse,
    HttpResourceResult,
    HttpResourceState,
    HttpResourceStatus,
    PlatformFnMutationConfig,
    PlatformRequestMutationConfig,
    ResourceFetcherFn,
    ResourceRequest,
    UnwrapHttpResponse,
} from '../../src/index';

describe('@bank/http-react public API surface', () => {
    it('maintains a stable, collision-free v1 runtime export surface', () => {
        expect(Object.keys(api).toSorted()).toEqual([
            'HttpError',
            'HttpPlatformProvider',
            'PlatformClient',
            'createPlatformClient',
            'isHttpError',
            'isPlatformClient',
            'useApiClient',
            'useHttpLoading',
            'useMutation',
            'usePlatformClient',
            'useResource',
        ]);
    });

    it('preserves public TypeScript contract exports', () => {
        expectTypeOf<HttpResourceStatus>().toEqualTypeOf<'idle' | 'loading' | 'success' | 'error'>();
        expectTypeOf<HttpMutationStatus>().toEqualTypeOf<'idle' | 'loading' | 'success' | 'error'>();
        expectTypeOf<HttpMutationCallbackPhase>().toEqualTypeOf<'onSuccess' | 'onError'>();
        expectTypeOf<HttpResourceResult<string>['state']>().toEqualTypeOf<HttpResourceState<string>>();
        expectTypeOf<HttpMutationResult<number, string>['state']>().toEqualTypeOf<HttpMutationState<string>>();
        expectTypeOf<HttpPlatformInterceptor>().toBeFunction();
        expectTypeOf<HttpPlatformResponse<string>['data']>().toEqualTypeOf<string>();
        expectTypeOf<HttpPlatformProviderProps>().not.toBeNever();
        expectTypeOf<ResourceFetcherFn<string, readonly [string, { page: number }]>>().toBeFunction();
        expectTypeOf<ResourceRequest['url']>().toEqualTypeOf<string>();
        expectTypeOf<UnwrapHttpResponse<HttpPlatformResponse<number>>>().toEqualTypeOf<number>();
        expectTypeOf<PlatformRequestMutationConfig<number, string>['request']>().toBeFunction();
        expectTypeOf<PlatformFnMutationConfig<number, HttpPlatformResponse<string>>['mutationFn']>().toBeFunction();
    });
});
