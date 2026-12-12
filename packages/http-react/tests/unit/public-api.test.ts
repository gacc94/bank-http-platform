import { describe, expect, expectTypeOf, it } from 'vitest';

import * as api from '../../src/index';
import type {
    HttpErrorHandler,
    HttpErrorMapper,
    HttpErrorOutcome,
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
    ProblemDetailsMapperOptions,
    ResourceFetcherFn,
    ResourceRequest,
    ResponseParser,
    SafeResult,
    StandardSchemaV1,
    UnwrapHttpResponse,
} from '../../src/index';

interface ReactPublicTypeContract {
    errorOutcome: HttpErrorOutcome;
    resourceStatus: HttpResourceStatus;
    mutationStatus: HttpMutationStatus;
    mutationPhase: HttpMutationCallbackPhase;
    resourceState: HttpResourceResult<string>['state'];
    mutationState: HttpMutationResult<number, string>['state'];
    interceptor: HttpPlatformInterceptor;
    errorMapper: HttpErrorMapper;
    errorHandler: HttpErrorHandler;
    responseData: HttpPlatformResponse<string>['data'];
    providerProps: HttpPlatformProviderProps;
    resourceFetcher: ResourceFetcherFn<string, readonly [string, { page: number }]>;
    requestUrl: ResourceRequest['url'];
    unwrappedResponse: UnwrapHttpResponse<HttpPlatformResponse<number>>;
    requestMutationBuilder: PlatformRequestMutationConfig<number, string>['request'];
    fnMutationBuilder: PlatformFnMutationConfig<number, HttpPlatformResponse<string>>['mutationFn'];
    problemDetailsOptions: ProblemDetailsMapperOptions;
    responseParser: ResponseParser<number>;
    standardSchema: StandardSchemaV1<string, number>;
    safeResult: SafeResult<number, 'INSUFFICIENT_FUNDS'>;
}

interface ExpectedReactPublicTypeContract {
    errorOutcome: 'not_sent' | 'unknown' | 'rejected' | 'succeeded';
    resourceStatus: 'idle' | 'loading' | 'success' | 'error';
    mutationStatus: 'idle' | 'loading' | 'success' | 'error';
    mutationPhase: 'onSuccess' | 'onError';
    resourceState: HttpResourceState<string>;
    mutationState: HttpMutationState<string>;
    interceptor: (...args: never[]) => unknown;
    errorMapper: (...args: never[]) => unknown;
    errorHandler: (...args: never[]) => unknown;
    responseData: string;
    providerProps: HttpPlatformProviderProps;
    resourceFetcher: (...args: never[]) => unknown;
    requestUrl: string;
    unwrappedResponse: number;
    requestMutationBuilder: (...args: never[]) => unknown;
    fnMutationBuilder: (...args: never[]) => unknown;
    problemDetailsOptions: ProblemDetailsMapperOptions;
    responseParser: ResponseParser<number>;
    standardSchema: StandardSchemaV1<string, number>;
    safeResult: SafeResult<number, 'INSUFFICIENT_FUNDS'>;
}

describe('@bank-http/react public API surface', () => {
    it('maintains a stable, collision-free v1 runtime export surface', () => {
        const exportedKeys = Object.keys(api).toSorted();

        expect(exportedKeys).toEqual([
            'HttpError',
            'HttpPlatformProvider',
            'PlatformClient',
            'createPlatformClient',
            'createProblemDetailsMapper',
            'encodePath',
            'isAuthError',
            'isHttpError',
            'isPlatformClient',
            'isValidationError',
            'problemDetailsMapper',
            'safe',
            'useApiClient',
            'useHttpLoading',
            'useMutation',
            'usePlatformClient',
            'useResource',
        ]);
    });

    it('preserves public TypeScript contract exports', () => {
        expectTypeOf<ReactPublicTypeContract>().toMatchTypeOf<ExpectedReactPublicTypeContract>();
    });
});
