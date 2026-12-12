import { describe, expect, expectTypeOf, it } from 'vitest';

import * as api from '../../src/index';
import type {
    HttpErrorHandler,
    HttpErrorMapper,
    HttpErrorOutcome,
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
    ProblemDetailsMapperOptions,
    ResourceFetcherFn,
    ResourceRequest,
    ResponseParser,
    SafeResult,
    StandardSchemaV1,
    UnwrapHttpResponse,
} from '../../src/index';

interface AngularPublicTypeContract {
    errorOutcome: HttpErrorOutcome;
    resourceStatus: HttpResourceStatus;
    mutationStatus: HttpMutationStatus;
    mutationPhase: HttpMutationCallbackPhase;
    resourceStateSignal: HttpResourceRef<string>['state'];
    mutationStateSignal: HttpMutationRef<number, string>['state'];
    interceptor: HttpPlatformInterceptor;
    errorMapper: HttpErrorMapper;
    errorHandler: HttpErrorHandler;
    responseData: HttpPlatformResponse<string>['data'];
    featureKind: HttpPlatformFeature['kind'];
    platformInput: HttpPlatformInput;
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

interface ExpectedAngularPublicTypeContract {
    errorOutcome: 'not_sent' | 'unknown' | 'rejected' | 'succeeded';
    resourceStatus: 'idle' | 'loading' | 'success' | 'error';
    mutationStatus: 'idle' | 'loading' | 'success' | 'error';
    mutationPhase: 'onSuccess' | 'onError';
    resourceStateSignal: () => HttpResourceState<string>;
    mutationStateSignal: () => HttpMutationState<string>;
    interceptor: (...args: never[]) => unknown;
    errorMapper: (...args: never[]) => unknown;
    errorHandler: (...args: never[]) => unknown;
    responseData: string;
    featureKind: 'interceptors' | 'retry' | 'errorMapper' | 'errorHandler';
    platformInput: HttpPlatformInput;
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

describe('@bank-http/angular public API surface', () => {
    it('maintains a stable, collision-free v1 runtime export surface', () => {
        const exportedKeys = Object.keys(api).toSorted();

        expect(exportedKeys).toEqual([
            'HTTP_PLATFORM_CLIENT',
            'HttpError',
            'PlatformClient',
            'createPlatformClient',
            'createProblemDetailsMapper',
            'encodePath',
            'injectApiClient',
            'injectHttpLoading',
            'injectMutation',
            'injectPlatformClient',
            'injectResource',
            'isAuthError',
            'isHttpError',
            'isPlatformClient',
            'isValidationError',
            'problemDetailsMapper',
            'provideHttpPlatform',
            'safe',
            'withHttpErrorHandler',
            'withHttpErrorMapper',
            'withHttpInterceptors',
            'withHttpRetry',
        ]);
    });

    it('preserves collision-free public TypeScript contract exports', () => {
        expectTypeOf<AngularPublicTypeContract>().toMatchTypeOf<ExpectedAngularPublicTypeContract>();
    });
});
