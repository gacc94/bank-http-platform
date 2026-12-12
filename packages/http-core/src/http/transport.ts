import { hasHeaderCaseInsensitive } from '../utils/headers';
import { HttpError, isHttpError } from './errors';
import type { HttpTransport, NormalizedRequest, RawResponse } from './types';

// Maximum safe 32-bit signed integer delay accepted by `setTimeout` (~24.8 days).
// Passing `Infinity`, `0`, or values above this ceiling overflows `setTimeout` to 1ms.
const MAX_SAFE_TIMER_MS = 2_147_483_647;

export function isValidTimerMs(ms: number | undefined): ms is number {
    return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 && ms <= MAX_SAFE_TIMER_MS;
}

export function isReadableStreamBody(body: unknown): body is ReadableStream {
    return typeof ReadableStream !== 'undefined' && body instanceof ReadableStream;
}

function isRawBody(body: unknown): body is BodyInit {
    return (
        typeof body === 'string' ||
        body instanceof FormData ||
        body instanceof Blob ||
        body instanceof URLSearchParams ||
        body instanceof ArrayBuffer ||
        ArrayBuffer.isView(body) ||
        isReadableStreamBody(body)
    );
}

type FetchRequestInitWithDuplex = RequestInit & { duplex?: 'half' };

/**
 * Default `HttpTransport` implementation backed by the standard Web `fetch` API
 * and `AbortController` (zero runtime dependencies, works across browsers,
 * Web Workers, and Node 18+ SSR).
 *
 * Uses a dedicated internal `AbortController` linked to both the per-request
 * timeout timer and any caller-supplied `AbortSignal`. Separating those two
 * triggers guarantees `TIMEOUT_ERROR` (retryable) is never confused with
 * `ABORTED_ERROR` (intentional cancellation on route change or unmount).
 */
export class FetchTransport implements HttpTransport {
    private readonly fetchImpl: typeof fetch;

    constructor(fetchImpl?: typeof fetch) {
        this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    }

    async send(request: NormalizedRequest): Promise<RawResponse> {
        const controller = new AbortController();
        let timedOut = false;

        const onExternalAbort = () => {
            controller.abort(request.signal?.reason);
        };

        if (request.signal) {
            if (request.signal.aborted) {
                throw new HttpError({
                    code: 'ABORTED_ERROR',
                    message: 'Request was aborted before dispatch',
                    correlationId: request.correlationId,
                    retryable: false,
                    cause: request.signal.reason,
                });
            }
            request.signal.addEventListener('abort', onExternalAbort, { once: true });
        }

        const timeoutHandle = isValidTimerMs(request.timeoutMs)
            ? setTimeout(() => {
                  timedOut = true;
                  controller.abort();
              }, request.timeoutMs)
            : undefined;

        try {
            const hasBody = request.body !== undefined && request.body !== null && request.method !== 'GET';
            const headers: Record<string, string> = { ...request.headers };

            let serializedBody: BodyInit | undefined;
            if (hasBody) {
                if (isRawBody(request.body)) {
                    serializedBody = request.body;
                } else {
                    if (!hasHeaderCaseInsensitive(headers, 'content-type')) {
                        headers['Content-Type'] = 'application/json';
                    }
                    try {
                        serializedBody = JSON.stringify(request.body);
                    } catch (cause) {
                        throw new HttpError({
                            code: 'UNKNOWN_ERROR',
                            message: 'Failed to serialize request body as JSON',
                            correlationId: request.correlationId,
                            retryable: false,
                            cause,
                        });
                    }
                    // `JSON.stringify` returns `undefined` (without throwing) for
                    // non-JSON values such as functions or Symbols; fail explicitly
                    // instead of silently sending a bodyless request.
                    if (serializedBody === undefined) {
                        throw new HttpError({
                            code: 'UNKNOWN_ERROR',
                            message: 'Request body cannot be serialized as JSON',
                            correlationId: request.correlationId,
                            retryable: false,
                        });
                    }
                }
            }

            try {
                // Validate RFC 9110 header names/values up front so malformed headers
                // (e.g. CRLF injection) fail as non-retryable UNKNOWN_ERROR instead of
                // being misclassified as retryable NETWORK_ERROR when fetch rejects.
                assertValidHeaders(headers);
            } catch (cause) {
                throw new HttpError({
                    code: 'UNKNOWN_ERROR',
                    message: 'Invalid HTTP request headers',
                    correlationId: request.correlationId,
                    retryable: false,
                    cause,
                });
            }

            const init: FetchRequestInitWithDuplex = {
                method: request.method,
                headers,
                body: serializedBody,
                signal: controller.signal,
                ...(request.credentials ? { credentials: request.credentials } : {}),
                // Chrome and Node/undici require `duplex: 'half'` when streaming a ReadableStream body.
                ...(isReadableStreamBody(serializedBody) ? { duplex: 'half' } : {}),
            };

            const fetchFn = this.fetchImpl;
            const response = await fetchFn(request.url, init);

            // Non-OK responses (e.g. a gateway 502/503 returning HTML with a misleading
            // `application/json` header) are parsed leniently so HTTP status classification
            // and retry policies take precedence over `PARSE_ERROR`.
            const data = await parseResponseBody(response, request.correlationId, { lenient: !response.ok });

            return {
                status: response.status,
                ok: response.ok,
                headers: response.headers,
                data,
            };
        } catch (error) {
            if (isHttpError(error)) {
                throw error;
            }

            if (timedOut) {
                throw new HttpError({
                    code: 'TIMEOUT_ERROR',
                    message: `Request timed out after ${request.timeoutMs}ms`,
                    correlationId: request.correlationId,
                    retryable: true,
                    cause: error,
                });
            }

            if (controller.signal.aborted) {
                throw new HttpError({
                    code: 'ABORTED_ERROR',
                    message: 'Request was aborted',
                    correlationId: request.correlationId,
                    retryable: false,
                    cause: error,
                });
            }

            throw new HttpError({
                code: 'NETWORK_ERROR',
                message: 'Network error while communicating with service',
                correlationId: request.correlationId,
                retryable: true,
                cause: error,
            });
        } finally {
            if (timeoutHandle !== undefined) {
                clearTimeout(timeoutHandle);
            }
            request.signal?.removeEventListener('abort', onExternalAbort);
        }
    }
}

function assertValidHeaders(headers: Record<string, string>): Headers {
    return new Headers(headers);
}

async function parseResponseBody(
    response: Response,
    correlationId: string,
    options: { lenient: boolean },
): Promise<unknown> {
    if (response.status === 204 || response.status === 205) {
        return null;
    }

    const text = await response.text();
    if (text.length === 0) {
        return null;
    }

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    const expectsJson = contentType.includes('application/json') || contentType.includes('+json');

    if (expectsJson) {
        try {
            return JSON.parse(text) as unknown;
        } catch (cause) {
            if (options.lenient) {
                return text;
            }
            throw new HttpError({
                code: 'PARSE_ERROR',
                status: response.status,
                message: 'Failed to parse JSON response body',
                correlationId,
                retryable: false,
                cause,
            });
        }
    }

    return text;
}
