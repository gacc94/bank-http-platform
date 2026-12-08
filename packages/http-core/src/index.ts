// Primitives
export { Subscribable, type Listener } from './primitives/subscribable';

// Utils
export { mergeHeaders } from './utils/headers';
export { buildRequestUrl, normalizeRoutePath } from './utils/url';

// HTTP layer
export { createApiClient } from './http/api-client';
export {
    HttpError,
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    extractErrorMessage,
    isHttpError,
    normalizeUnknownError,
    type HttpErrorCode,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpErrorOptions,
} from './http/errors';
export { InterceptorManager, runInterceptorPipeline } from './http/interceptors';
export { LoadingManager, type LoadingSnapshot } from './http/loading-manager';
export { executeWithRetry, isIdempotentMethod } from './http/resilience';
export { FetchTransport } from './http/transport';
export type {
    ApiClient,
    HttpClientConfig,
    HttpInterceptor,
    HttpMethod,
    HttpResponse,
    HttpTransport,
    NextFn,
    NormalizedRequest,
    QueryParams,
    QueryParamValue,
    RawResponse,
    RequestOptions,
    RetryConfig,
} from './http/types';

// State layer
export {
    deriveResourceKeyFromUrl,
    hashResourceKey,
    matchesResourcePrefix,
    normalizeResourceKey,
    type NormalizedResourceKey,
    type ResourceKey,
} from './state/key';
export {
    Mutation,
    type MutationCallbackPhase,
    type MutationCallbacks,
    type MutationFn,
    type MutationState,
    type MutationStatus,
} from './state/mutation';
export {
    PlatformClient,
    createPlatformClient,
    isPlatformClient,
    type PlatformMutationOptions,
    type PlatformResourceFetcher,
} from './state/platform-client';
export {
    IDLE_RESOURCE_STATE,
    Resource,
    type ResourceFetcher,
    type ResourceState,
    type ResourceStatus,
} from './state/resource';
