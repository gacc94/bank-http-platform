// Angular DI & provider configuration
export {
    withCredentials,
    withErrorHandler,
    withErrorMapper,
    withHeaders,
    withInterceptors,
    withRetry,
    type HttpPlatformFeature,
} from './features';
export { provideHttpPlatform, type HttpPlatformInput } from './provide';
export { HTTP_PLATFORM_CLIENT, injectApiClient, injectPlatformClient } from './tokens';

// Angular Signals reactive primitives
export { injectHttpLoading, injectHttpLoadingState, type InjectLoadingOptions } from './inject-loading';
export {
    injectHttpDelete,
    injectHttpPost,
    injectHttpPut,
    injectMutation,
    type InjectHttpMutationOptions,
    type InjectMutationOptions,
    type MutationRef,
} from './inject-mutation';
export {
    injectHttpGet,
    injectResource,
    type InjectHttpGetOptions,
    type InjectResourceOptions,
    type ResourceRef,
} from './inject-resource';

// Curated re-exports from @bank/http-core so Angular apps only need @bank/http-angular
export {
    HttpError,
    PlatformClient,
    createPlatformClient,
    isHttpError,
    isPlatformClient,
    type ApiClient,
    type HttpClientConfig,
    type HttpErrorCode,
    type HttpInterceptor,
    type HttpMethod,
    type HttpResponse,
    type HttpTransport,
    type LoadingSnapshot,
    type MutationCallbackPhase,
    type MutationState,
    type MutationStatus,
    type NormalizedRequest,
    type PlatformMutationOptions,
    type QueryParamValue,
    type QueryParams,
    type RawResponse,
    type RequestOptions,
    type ResourceKey,
    type ResourceState,
    type ResourceStatus,
    type RetryConfig,
} from '@bank/http-core';
