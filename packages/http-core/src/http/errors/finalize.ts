import { withUnknownOutcomeSafety } from '../resilience';
import { isSuccessStatus, isValidHttpStatus } from '../status';
import type { HttpMethod } from '../types';
import { normalizeUnknownError } from './classify';
import { composeErrorMappers, runErrorMapperIsolated } from './compose';
import { HttpError, type HttpErrorMapper, type HttpErrorOutcome } from './http-error';

export interface ErrorPipelineContext {
    readonly method: HttpMethod;
    readonly headers: Record<string, string>;
    readonly correlationId?: string;
    readonly deadlineTimedOut?: boolean;
    readonly deadlineMs?: number;
    readonly dispatched?: boolean;
    /** HTTP status of the last completed transport response (e.g. `201` when a post-response interceptor throws). */
    readonly responseStatus?: number;
    /** Server request/trace ID captured from the last completed transport response, if any. */
    readonly serverRequestId?: string;
    readonly errorMapper?: HttpErrorMapper | readonly HttpErrorMapper[];
}

/**
 * Allows `errorMapper` to refine `outcome` only when domain/server evidence
 * justifies it, while preventing mappers from ever weakening execution safety:
 *
 * - `'succeeded'` and `'not_sent'` are strictly immutable.
 * - `'unknown'` may only be refined to `'succeeded'` when `hasServerEvidence`
 *   (a valid HTTP status `>= 100` integer, e.g. a `500` whose body confirms
 *   commit) — never on a network drop, timeout, or non-HTTP `status: 0` with
 *   no server response, and never downgraded to `'rejected'` or `'not_sent'`.
 * - `'rejected'` may be refined to `'succeeded'` (e.g. `409 DUPLICATE_REQUEST`)
 *   or conservative `'unknown'`, never back to `'not_sent'`.
 */
function canRefineOutcome(
    from: HttpErrorOutcome | undefined,
    to: HttpErrorOutcome | undefined,
    hasServerEvidence: boolean,
): boolean {
    if (to === undefined) {
        return false;
    }
    if (from === undefined || from === to) {
        return true;
    }
    if (from === 'succeeded' || from === 'not_sent') {
        return false;
    }
    if (from === 'unknown') {
        return to === 'succeeded' && hasServerEvidence;
    }
    // from === 'rejected': allow domain refinement to `'succeeded'` (e.g. 409 already processed)
    // or conservative `'unknown'`, never back to `'not_sent'`.
    return to === 'succeeded' || to === 'unknown';
}

export interface FinalizedErrorResult {
    readonly error: HttpError;
    /**
     * `true` when the original normalized error was `ABORTED_ERROR` (evaluated
     * before `errorMapper` so a mapper cannot accidentally force normal
     * cancellations into global `onError` telemetry).
     */
    readonly wasAborted: boolean;
    /** First exception thrown by an `errorMapper` during finalization, if any. */
    readonly mapperError?: unknown;
}

/**
 * Runs the complete HTTP error finalization pipeline in a deterministic,
 * unit-testable sequence:
 *
 * 1. Normalize unknown errors into `HttpError` with default `outcome` (`not_sent` / `unknown`).
 * 2. Promote deadline-triggered aborts into non-retryable `TIMEOUT_ERROR`.
 * 3. Capture `wasAborted` from the original error code (prior to `errorMapper`).
 * 4. Apply `withUnknownOutcomeSafety` so mappers observe accurate retryability.
 * 5. Execute `errorMapper` in an isolated boundary capturing any mapper failure.
 * 6. Re-enforce banking safety invariants (`outcome`, `serverRequestId`,
 *    `withUnknownOutcomeSafety`) so a mapper can never weaken safety guarantees.
 */
export function finalizeError(error: unknown, ctx: ErrorPipelineContext): FinalizedErrorResult {
    const defaultOutcome: HttpErrorOutcome =
        ctx.responseStatus !== undefined && isSuccessStatus(ctx.responseStatus)
            ? 'succeeded'
            : ctx.dispatched
              ? 'unknown'
              : 'not_sent';
    let rawNormalized = normalizeUnknownError(error, ctx.correlationId, { defaultOutcome });
    if (rawNormalized.serverRequestId === undefined && ctx.serverRequestId !== undefined) {
        rawNormalized = rawNormalized.with({ serverRequestId: ctx.serverRequestId });
    }

    const normalizedBase =
        ctx.deadlineTimedOut && rawNormalized.code === 'ABORTED_ERROR'
            ? new HttpError({
                  code: 'TIMEOUT_ERROR',
                  ...(rawNormalized.status !== undefined ? { status: rawNormalized.status } : {}),
                  outcome: rawNormalized.outcome ?? defaultOutcome,
                  message: `Request exceeded total deadline of ${ctx.deadlineMs}ms`,
                  correlationId: rawNormalized.correlationId ?? ctx.correlationId,
                  serverRequestId: rawNormalized.serverRequestId ?? ctx.serverRequestId,
                  retryable: false,
                  cause: rawNormalized,
              })
            : rawNormalized;

    const wasAborted = normalizedBase.code === 'ABORTED_ERROR';
    const safeNormalized = withUnknownOutcomeSafety(normalizedBase, ctx.method, ctx.headers);

    let mapperError: unknown;
    let mapped = safeNormalized;
    const resolvedMapper =
        typeof ctx.errorMapper === 'function'
            ? ctx.errorMapper
            : ctx.errorMapper
              ? composeErrorMappers(ctx.errorMapper)
              : undefined;
    if (resolvedMapper) {
        mapped = runErrorMapperIsolated(resolvedMapper, safeNormalized, ctx.correlationId, (thrown) => {
            if (mapperError === undefined) {
                mapperError = thrown;
            }
        });
    }

    // Re-enforce authoritative banking invariants after user-provided `errorMapper`:
    // a mapper may customize `message` / `reason` and refine `outcome` only when
    // domain/server evidence permits (e.g. `409 DUPLICATE_REQUEST` -> `'succeeded'`),
    // never weakening a known server `outcome`, fabricating `'succeeded'` without a
    // server response, losing `serverRequestId`, or flipping `retryable` back to `true`
    // on an unsafe non-idempotent / succeeded / not-sent error.
    let hardened = mapped;
    const hasServerEvidence = safeNormalized.status !== undefined && isValidHttpStatus(safeNormalized.status);
    const needsOutcomeRestore =
        safeNormalized.outcome !== undefined &&
        !canRefineOutcome(safeNormalized.outcome, hardened.outcome, hasServerEvidence);
    const needsServerIdRestore = safeNormalized.serverRequestId !== undefined && hardened.serverRequestId === undefined;
    if (needsOutcomeRestore || needsServerIdRestore) {
        hardened = hardened.with({
            ...(needsOutcomeRestore ? { outcome: safeNormalized.outcome } : {}),
            ...(needsServerIdRestore ? { serverRequestId: safeNormalized.serverRequestId } : {}),
        });
    }

    const finalError = withUnknownOutcomeSafety(hardened, ctx.method, ctx.headers);

    return {
        error: finalError,
        wasAborted,
        ...(mapperError !== undefined ? { mapperError } : {}),
    };
}
