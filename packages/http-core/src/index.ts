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
export { isValidTimerMs } from './utils/timers';
export {
    buildRequestUrl,
    encodePath,
    normalizeRoutePath,
    sanitizeUrlForTelemetry,
    type BuildRequestUrlOptions,
} from './utils/url';

// HTTP layer
export {
    bindAbortSignalToClient,
    createApiClient,
    isApiClient,
    isHttpResponse,
    unwrapResponseData,
} from './http/api-client';
export {
    HttpError,
    composeErrorHandlers,
    composeErrorMappers,
    createHttpStatusError,
    createParseError,
    createProblemDetailsMapper,
    createRequestError,
    extractErrorMessage,
    extractServerRequestId,
    finalizeError,
    isAuthError,
    isHttpError,
    isValidationError,
    normalizeUnknownError,
    problemDetailsMapper,
    safe,
    type ComposeErrorMappersOptions,
    type CreateParseErrorMetadata,
    type CreateRequestErrorMetadata,
    type ErrorPipelineContext,
    type ExtractErrorMessageOptions,
    type FinalizedErrorResult,
    type HttpErrorCode,
    type HttpErrorContext,
    type HttpErrorHandler,
    type HttpErrorMapper,
    type HttpErrorOptions,
    type HttpErrorOutcome,
    type NormalizeUnknownErrorOptions,
    type ProblemDetailsMapperOptions,
    type SafeResult,
    type SerializedHttpError,
} from './http/errors';
export { InterceptorManager, runInterceptorPipeline } from './http/interceptors';
export { LoadingManager, type LoadingSnapshot, type ReadonlyLoadingState } from './http/loading-manager';
export {
    StandardSchemaValidationError,
    executeResponseParser,
    isStandardSchema,
    type ResponseParser,
    type ResponseParserFn,
    type StandardSchemaV1,
} from './http/parser';
export {
    RETRYABLE_STATUSES,
    executeWithRetry,
    inferStatusOutcome,
    isIdempotentMethod,
    isRetryableErrorCode,
    isRetryableStatus,
    parseRetryAfterMs,
    withUnknownOutcomeSafety,
} from './http/resilience';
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
    type ResourceRequest,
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
