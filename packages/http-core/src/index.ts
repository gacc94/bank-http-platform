// Primitives
export { Subscribable, type Listener } from './primitives/subscribable.js';

// Utils
export { hasHeaderCaseInsensitive, mergeHeaders } from './utils/headers.js';
export { buildRequestUrl, normalizeRoutePath } from './utils/url.js';

// HTTP layer
export { createApiClient } from './http/api-client.js';
export {
    HttpError,
    createHttpStatusError,
    extractErrorMessage,
    isHttpError,
    normalizeUnknownError,
    type HttpErrorCode,
    type HttpErrorOptions,
} from './http/errors.js';
export { InterceptorManager, runInterceptorPipeline } from './http/interceptors.js';
export { LoadingManager, type LoadingSnapshot } from './http/loading-manager.js';
export { executeWithRetry, isIdempotentMethod } from './http/resilience.js';
export { FetchTransport } from './http/transport.js';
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
} from './http/types.js';

// State layer
export {
    hashResourceKey,
    matchesResourcePrefix,
    normalizeResourceKey,
    type NormalizedResourceKey,
    type ResourceKey,
} from './state/key.js';
export {
    Mutation,
    type MutationCallbacks,
    type MutationFn,
    type MutationState,
    type MutationStatus,
} from './state/mutation.js';
export {
    PlatformClient,
    createPlatformClient,
    isPlatformClient,
    type PlatformMutationOptions,
} from './state/platform-client.js';
export { Resource, type ResourceFetcher, type ResourceState, type ResourceStatus } from './state/resource.js';
