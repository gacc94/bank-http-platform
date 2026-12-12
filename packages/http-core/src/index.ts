// Primitives
export {
    Subscribable,
    type ExternalStore,
    type Listener,
    type ListenerErrorHandler,
    type SubscribableOptions,
} from './primitives/subscribable';

// Utils
export { mergeHeaders } from './utils/headers';
export { buildRequestUrl, encodePath, normalizeRoutePath, type BuildRequestUrlOptions } from './utils/url';

// HTTP layer
export { bindAbortSignalToClient, createApiClient, isHttpResponse, unwrapResponseData } from './http/api-client';
export {
    HttpError,
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    extractErrorMessage,
    isHttpError,
    normalizeUnknownError,
    type ExtractErrorMessageOptions,
    type HttpErrorCode,
    type HttpErrorContext,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpErrorOptions,
    type SerializedHttpError,
} from './http/errors';
export { InterceptorManager, runInterceptorPipeline } from './http/interceptors';
export { LoadingManager, type LoadingSnapshot, type ReadonlyLoadingState } from './http/loading-manager';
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
    ResourceRequest,
    RetryConfig,
    UnwrapHttpResponse,
} from './http/types';

// State layer
export {
    deriveResourceKeyFromRequest,
    deriveResourceKeyFromUrl,
    hashResourceInput,
    hashResourceKey,
    isInactiveResourceInput,
    isResourceRequest,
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
    type PlatformClientOptions,
    type PlatformFnMutationConfig,
    type PlatformMutationConfig,
    type PlatformMutationOptions,
    type PlatformRequestMutationConfig,
    type PlatformResourceFetcher,
    type PlatformResourceOptions,
} from './state/platform-client';
export {
    IDLE_RESOURCE_STATE,
    Resource,
    type ResourceFetcher,
    type ResourceState,
    type ResourceStatus,
} from './state/resource';
