// Angular DI & provider configuration
export {
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
    type HttpPlatformFeature,
} from './features';
export { provideHttpPlatform, type HttpPlatformInput } from './provide';
export { HTTP_PLATFORM_CLIENT, injectApiClient, injectPlatformClient } from './tokens';

// Angular Signals reactive primitives
export { injectHttpLoading, type InjectLoadingOptions } from './inject-loading';
export { injectMutation, type HttpMutationRef, type InjectMutationOptions } from './inject-mutation';
export {
    injectResource,
    type HttpResourceRef,
    type InjectResourceOptions,
    type ResourceFetcherFn,
    type ResourceRequestInput,
} from './inject-resource';

// Curated re-exports from @bank-http/core (aliased where Angular exports a homonym)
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
