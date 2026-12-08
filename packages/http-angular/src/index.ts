// Angular DI & provider configuration
export { withErrorHandler, withErrorMapper, withInterceptors, withRetry, type HttpPlatformFeature } from './features';
export { provideHttpPlatform, type HttpPlatformInput } from './provide';
export { HTTP_PLATFORM_CLIENT, injectApiClient, injectPlatformClient } from './tokens';

// Angular Signals reactive primitives
export { injectHttpLoading, type InjectLoadingOptions } from './inject-loading';
export { injectMutation, type HttpMutationRef, type InjectMutationOptions } from './inject-mutation';
export { injectResource, type HttpResourceRef, type InjectResourceOptions } from './inject-resource';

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
