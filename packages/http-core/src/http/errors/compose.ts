import { normalizeUnknownError } from './classify';
import type { HttpError, HttpErrorContext, HttpErrorHandler, HttpErrorMapper } from './http-error';

export interface ComposeErrorMappersOptions {
    /**
     * Optional observer notified when an individual mapper in the chain throws.
     * The failing mapper is skipped so earlier mappings are preserved and
     * subsequent mappers continue executing.
     */
    readonly onMapperError?: (error: unknown, current: HttpError) => void;
}

type ComposedMapperRunner = (initialError: HttpError, reportFailure?: (error: unknown) => void) => HttpError;

const COMPOSED_MAPPER_RUNNER = Symbol.for('@bank-http/core.composed-mapper-runner');

type BrandedErrorMapper = HttpErrorMapper & {
    readonly [COMPOSED_MAPPER_RUNNER]?: ComposedMapperRunner;
};

function notifyMapperError(
    handler: ((error: unknown, current: HttpError) => void) | undefined,
    thrown: unknown,
    current: HttpError,
): void {
    if (!handler) {
        return;
    }
    try {
        handler(thrown, current);
    } catch {
        // Isolate observer errors so error mapping never aborts.
    }
}

/**
 * Invokes an `HttpErrorMapper` (standalone or created via `composeErrorMappers`)
 * with per-mapper isolation, reporting any thrown mapper failure through
 * `reportFailure` while preserving valid mappings.
 */
export function runErrorMapperIsolated(
    mapper: HttpErrorMapper,
    initialError: HttpError,
    correlationId: string | undefined,
    reportFailure: (error: unknown) => void,
): HttpError {
    const branded = mapper as BrandedErrorMapper;
    const runner = branded[COMPOSED_MAPPER_RUNNER];
    if (runner) {
        return runner(initialError, reportFailure);
    }

    try {
        return normalizeUnknownError(mapper(initialError), correlationId);
    } catch (thrown) {
        reportFailure(thrown);
        return initialError;
    }
}

/**
 * Composes multiple domain error mappers in registration order into a single
 * pipeline function. Each mapper runs in its own error boundary: if one throws,
 * it is skipped without losing the work of earlier mappers or blocking later
 * ones. Returns `undefined` when given an empty list.
 */
export function composeErrorMappers(
    mappers: readonly HttpErrorMapper[],
    options?: ComposeErrorMappersOptions,
): HttpErrorMapper | undefined {
    if (mappers.length === 0) {
        return undefined;
    }
    if (mappers.length === 1 && !options?.onMapperError) {
        return mappers[0];
    }

    const pipeline = [...mappers];
    const run: ComposedMapperRunner = (initialError, reportFailure) => {
        let current = initialError;
        for (const mapper of pipeline) {
            current = runErrorMapperIsolated(mapper, current, current.correlationId, (thrown) => {
                notifyMapperError(options?.onMapperError, thrown, current);
                reportFailure?.(thrown);
            });
        }
        return current;
    };

    const composed: BrandedErrorMapper = Object.assign((initialError: HttpError): HttpError => run(initialError), {
        [COMPOSED_MAPPER_RUNNER]: run,
    });

    return composed;
}

async function invokeHandlerIsolated(
    handler: HttpErrorHandler,
    error: HttpError,
    context?: HttpErrorContext,
): Promise<void> {
    try {
        await handler(error, context);
    } catch {
        // Isolate individual error handlers so one broken observer
        // cannot prevent sibling handlers from running.
    }
}

/**
 * Composes multiple side-effect error observers concurrently via
 * `Promise.allSettled` with isolated error boundaries so a slow or failing
 * observer (e.g. remote telemetry) never delays or blocks sibling handlers
 * (such as a `401` redirect). Returns `undefined` when given an empty list.
 */
export function composeErrorHandlers(handlers: readonly HttpErrorHandler[]): HttpErrorHandler | undefined {
    if (handlers.length === 0) {
        return undefined;
    }

    const pipeline = [...handlers];
    return async (httpError: HttpError, context?: HttpErrorContext): Promise<void> => {
        await Promise.allSettled(pipeline.map((handler) => invokeHandlerIsolated(handler, httpError, context)));
    };
}
