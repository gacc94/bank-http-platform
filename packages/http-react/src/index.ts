// React Context & Provider
export { HttpPlatformProvider, useApiClient, usePlatformClient, type HttpPlatformProviderProps } from './context';

// React reactive hooks
export { useHttpLoading } from './use-loading';
export { useMutation, type HttpMutationResult } from './use-mutation';
export {
    useResource,
    type HttpResourceResult,
    type ResourceFetcherFn,
    type ResourceRequestInput,
    type UseResourceOptions,
} from './use-resource';

// Curated re-exports from @bank-http/core (symmetrical with @bank-http/angular)
export {
    HttpError,
    PlatformClient,
    createPlatformClient,
    encodePath,
    isAuthError,
    isHttpError,
    isPlatformClient,
    isValidationError,
    type ApiClient,
    type HttpClientConfig,
    type HttpErrorCode,
    type HttpErrorContext,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpErrorOutcome,
    type HttpInterceptor as HttpPlatformInterceptor,
    type HttpMethod,
    type HttpResponse as HttpPlatformResponse,
    type HttpTransport,
    type ListenerErrorHandler,
    type LoadingSnapshot,
    type MutationCallbackPhase as HttpMutationCallbackPhase,
    type MutationState as HttpMutationState,
    type MutationStatus as HttpMutationStatus,
    type NormalizedRequest,
    type PlatformFnMutationConfig,
    type PlatformMutationConfig,
    type PlatformMutationOptions,
    type PlatformRequestMutationConfig,
    type PlatformResourceOptions,
    type QueryParamValue,
    type QueryParams,
    type RawResponse,
    type ReadonlyLoadingState,
    type RequestOptions,
    type ResourceKey,
    type ResourceRequest,
    type ResourceState as HttpResourceState,
    type ResourceStatus as HttpResourceStatus,
    type RetryConfig,
    type SerializedHttpError,
    type UnwrapHttpResponse,
} from '@bank-http/core';
