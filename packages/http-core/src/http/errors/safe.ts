import { normalizeUnknownError } from './classify';
import type { HttpError } from './http-error';

/**
 * Discriminated Result union returned by `safe()`, allowing imperative callers
 * (services, scripts, chained validations) to handle `HttpError` as a typed
 * value without `try/catch` boilerplate.
 */
export type SafeResult<T, TReason extends string = string> =
    | { readonly ok: true; readonly data: T; readonly error: undefined }
    | { readonly ok: false; readonly data: undefined; readonly error: HttpError<TReason> };

/**
 * Wraps a Promise in a Result-style `{ ok, data, error }` tuple without changing
 * the core throw-based HTTP contract. Any rejection is normalized via
 * `normalizeUnknownError` so `error` is always a typed `HttpError<TReason>`.
 */
export async function safe<T, TReason extends string = string>(
    promise: PromiseLike<T>,
): Promise<SafeResult<T, TReason>> {
    try {
        const data = await promise;
        return { ok: true, data, error: undefined };
    } catch (thrown) {
        return {
            ok: false,
            data: undefined,
            error: normalizeUnknownError(thrown) as HttpError<TReason>,
        };
    }
}
